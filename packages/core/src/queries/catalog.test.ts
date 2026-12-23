import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Database } from '../db/client.js'
import { faqs, itineraryDays } from '../db/schema.js'
import { insertTour, openTestDatabase, resetTables, testDatabaseUrl } from '../test/db.js'
import { createCatalog } from './catalog.js'

const TODAY = '2026-11-24'

describe.skipIf(!testDatabaseUrl)('catalog（整合測試）', () => {
  let db: Database
  let close: () => Promise<void>
  let catalog: ReturnType<typeof createCatalog>

  beforeAll(async () => {
    ;({ db, close } = await openTestDatabase())
    catalog = createCatalog(db, { today: () => TODAY })
  })
  afterAll(async () => close())
  beforeEach(async () => resetTables(db))

  describe('searchTours', () => {
    it('只列出已發布且有可報名梯次的行程', async () => {
      await insertTour(db, { name: '正常團' }, [{ departDate: '2026-12-10' }])
      await insertTour(db, { name: '草稿團', status: 'draft' }, [{ departDate: '2026-12-10' }])
      await insertTour(db, { name: '下架團', status: 'archived' }, [{ departDate: '2026-12-10' }])
      await insertTour(db, { name: '沒梯次' })
      await insertTour(db, { name: '額滿團' }, [{ status: 'full', seatsLeft: 0 }])
      await insertTour(db, { name: '名額 0 但狀態沒改' }, [{ status: 'open', seatsLeft: 0 }])
      await insertTour(db, { name: '取消團' }, [{ status: 'cancelled' }])
      await insertTour(db, { name: '截止團' }, [{ status: 'closed' }])
      await insertTour(db, { name: '今天出發' }, [{ departDate: TODAY, returnDate: '2026-11-28' }])
      await insertTour(db, { name: '已出發' }, [
        { departDate: '2026-11-01', returnDate: '2026-11-05' },
      ])

      const result = await catalog.searchTours({})
      expect(result.map((t) => t.name)).toEqual(['正常團'])
    })

    it('priceFrom 與 nextDeparture 只看可報名的梯次', async () => {
      const { departures } = await insertTour(db, {}, [
        { departDate: '2026-12-01', price: 20000, status: 'full', seatsLeft: 0 },
        { departDate: '2026-12-15', price: 35000, seatsLeft: 4 },
        { departDate: '2027-01-10', price: 31000, seatsLeft: 9 },
      ])
      const [summary] = await catalog.searchTours({})
      expect(summary).toMatchObject({
        priceFrom: 31000,
        nextDeparture: {
          id: departures[1]!.id,
          departDate: '2026-12-15',
          price: 35000,
          seatsLeft: 4,
        },
      })
    })

    it('依線別、國家、地區、天數、類型篩選', async () => {
      await insertTour(db, { name: '北海道', area: '東北亞', country: '日本', region: '北海道' }, [
        {},
      ])
      await insertTour(db, { name: '首爾', area: '東北亞', country: '韓國', region: '首爾' }, [{}])
      await insertTour(
        db,
        { name: '瑞士', area: '歐洲', country: '瑞士', region: '阿爾卑斯', days: 10 },
        [{}],
      )
      await insertTour(db, { name: '郵輪', area: '郵輪', region: '沖繩', type: '郵輪' }, [{}])

      const names = async (filter: object) =>
        (await catalog.searchTours(filter)).map((t) => t.name).sort()

      expect(await names({ area: '東北亞' })).toEqual(['北海道', '首爾'].sort())
      expect(await names({ country: '韓國' })).toEqual(['首爾'])
      expect(await names({ region: '北海道' })).toEqual(['北海道'])
      expect(await names({ days: 10 })).toEqual(['瑞士'])
      expect(await names({ type: '郵輪' })).toEqual(['郵輪'])
    })

    it('依月份篩選，priceFrom 只算該月梯次', async () => {
      await insertTour(db, { name: '跨月團' }, [
        { departDate: '2026-12-05', price: 40000 },
        { departDate: '2027-01-20', price: 30000 },
      ])
      await insertTour(db, { name: '一月團' }, [{ departDate: '2027-01-03' }])

      const december = await catalog.searchTours({ month: '2026-12' })
      expect(december.map((t) => t.name)).toEqual(['跨月團'])
      expect(december[0]?.priceFrom).toBe(40000)
    })

    it('依年份篩選：只看那一年出發的梯次，priceFrom 和 nextDeparture 也只算那一年（實測：問明年卻顯示今年 12 月那梯）', async () => {
      const { departures } = await insertTour(db, { name: '跨年團' }, [
        { departDate: '2026-12-24', price: 139900 },
        { departDate: '2027-01-21', price: 129900 },
        { departDate: '2027-03-04', price: 132900 },
      ])
      await insertTour(db, { name: '今年團' }, [{ departDate: '2026-12-10' }])
      await insertTour(db, { name: '後年團' }, [{ departDate: '2028-01-05' }])

      const nextYear = await catalog.searchTours({ year: 2027 })
      expect(nextYear.map((t) => t.name)).toEqual(['跨年團'])
      expect(nextYear[0]).toMatchObject({
        priceFrom: 129900,
        nextDeparture: { id: departures[1]!.id, departDate: '2027-01-21' },
      })
    })

    it('依預算上限篩選（含等於）', async () => {
      await insertTour(db, { name: '便宜' }, [{ price: 25000 }])
      await insertTour(db, { name: '剛好' }, [{ price: 30000 }])
      await insertTour(db, { name: '太貴' }, [{ price: 30001 }])
      const result = await catalog.searchTours({ maxPrice: 30000 })
      expect(result.map((t) => t.name).sort()).toEqual(['便宜', '剛好'].sort())
    })

    it('promoOnly 是 true 只列優惠團；false 等於沒填，不會變成「只列非優惠」', async () => {
      await insertTour(db, { name: '優惠團', isPromo: true }, [{}])
      await insertTour(db, { name: '一般團' }, [{}])
      await insertTour(db, { name: '優惠但額滿', isPromo: true }, [{ seatsLeft: 0 }])

      const promoTours = await catalog.searchTours({ promoOnly: true })
      expect(promoTours.map((t) => t.name)).toEqual(['優惠團'])

      const allTours = await catalog.searchTours({ promoOnly: false })
      expect(allTours.map((t) => t.name).sort()).toEqual(['優惠團', '一般團'].sort())
    })

    it('place：國家、地區、會去的地方，任一個完全相同就符合', async () => {
      await insertTour(
        db,
        { name: '東京', country: '日本', region: '關東', destinations: ['東京', '輕井澤'] },
        [{}],
      )
      await insertTour(
        db,
        { name: '瑞士德國', country: '瑞士', region: '阿爾卑斯', destinations: ['德國', '慕尼黑'] },
        [{}],
      )
      await insertTour(
        db,
        { name: '基隆出發沖繩郵輪', country: '日本', region: '沖繩', destinations: ['那霸'] },
        [{}],
      )
      const names = async (place: string) =>
        (await catalog.searchTours({ place })).map((tour) => tour.name).sort()

      expect(await names('日本')).toEqual(['基隆出發沖繩郵輪', '東京'].sort())
      expect(await names('關東')).toEqual(['東京'])
      expect(await names('輕井澤')).toEqual(['東京'])
      expect(await names('德國')).toEqual(['瑞士德國'])
      // 只是出發地，沒有填進會去的地方
      expect(await names('基隆')).toEqual([])
      // 不做部分比對
      expect(await names('京')).toEqual([])
    })

    it('標籤要全部符合', async () => {
      await insertTour(db, { name: '雪＋溫泉', tags: ['賞雪', '溫泉', '美食'] }, [{}])
      await insertTour(db, { name: '只有溫泉', tags: ['溫泉'] }, [{}])
      const result = await catalog.searchTours({ tags: ['賞雪', '溫泉'] })
      expect(result.map((t) => t.name)).toEqual(['雪＋溫泉'])
    })

    it('查無資料回空陣列', async () => {
      expect(await catalog.searchTours({ country: '南極' })).toEqual([])
    })

    it('不合法條件直接丟錯', async () => {
      await expect(catalog.searchTours({ month: '13月' })).rejects.toThrow()
    })
  })

  describe('getTourDetail', () => {
    it('用 id 或 slug 取得行程、每日行程與可報名梯次', async () => {
      const { tour } = await insertTour(db, { slug: 'hokkaido-5d' }, [
        { departDate: '2027-01-10' },
        { departDate: '2026-12-10' },
        { departDate: '2026-12-20', status: 'cancelled' },
      ])
      await db.insert(itineraryDays).values([
        { tourId: tour.id, day: 2, title: '第二天', spots: ['小樽'] },
        { tourId: tour.id, day: 1, title: '第一天', spots: ['札幌'] },
      ])

      const bySlug = await catalog.getTourDetail('hokkaido-5d')
      const byId = await catalog.getTourDetail(tour.id)
      expect(byId).toEqual(bySlug)
      expect(bySlug?.itinerary.map((d) => d.day)).toEqual([1, 2])
      expect(bySlug?.departures.map((d) => d.departDate)).toEqual(['2026-12-10', '2027-01-10'])
    })

    it('未發布或不存在回 null', async () => {
      await insertTour(db, { slug: 'draft-tour', status: 'draft' })
      expect(await catalog.getTourDetail('draft-tour')).toBeNull()
      expect(await catalog.getTourDetail('nope')).toBeNull()
      expect(await catalog.getTourDetail('00000000-0000-0000-0000-000000000000')).toBeNull()
    })
  })

  describe('getDepartures', () => {
    it('列出指定日期之後的可報名梯次，依日期排序', async () => {
      const { tour } = await insertTour(db, {}, [
        { departDate: '2027-02-01' },
        { departDate: '2026-12-01' },
        { departDate: '2027-01-01', status: 'full', seatsLeft: 0 },
        { departDate: '2027-01-15' },
      ])
      const all = await catalog.getDepartures(tour.id)
      expect(all.map((d) => d.departDate)).toEqual(['2026-12-01', '2027-01-15', '2027-02-01'])

      const fromJanuary = await catalog.getDepartures(tour.id, '2027-01-01')
      expect(fromJanuary.map((d) => d.departDate)).toEqual(['2027-01-15', '2027-02-01'])
    })

    it('行程未發布回空陣列', async () => {
      const { tour } = await insertTour(db, { status: 'draft' }, [{}])
      expect(await catalog.getDepartures(tour.id)).toEqual([])
    })

    it('id 格式錯誤直接丟錯', async () => {
      await expect(catalog.getDepartures('not-a-uuid')).rejects.toThrow()
    })
  })

  describe('listPlaces', () => {
    it('列出已發布行程的國家、地區、會去的地方，不重複；額滿的也列，草稿不列', async () => {
      await insertTour(db, { country: '日本', region: '關東', destinations: ['東京', '輕井澤'] }, [
        {},
      ])
      await insertTour(db, { country: '日本', region: '北海道', destinations: ['札幌'] }, [{}])
      await insertTour(db, { country: '韓國', region: '首爾', destinations: ['首爾'] }, [
        { status: 'full' },
      ])
      await insertTour(db, { country: '義大利', region: '全區', status: 'draft' })

      const places = await catalog.listPlaces()
      expect([...places].sort()).toEqual(
        ['日本', '關東', '東京', '輕井澤', '北海道', '札幌', '韓國', '首爾'].sort(),
      )
      // 順序固定：清單會放進有快取的系統提示，順序變了快取就失效
      expect(await catalog.listPlaces()).toEqual(places)
    })
  })

  describe('listFaqs', () => {
    it('依分類與排序值列出，可只看單一分類', async () => {
      await db.insert(faqs).values([
        { category: '取消退費', question: 'B', answer: '-', sortOrder: 2 },
        { category: '取消退費', question: 'A', answer: '-', sortOrder: 1 },
        { category: '報名付款', question: 'C', answer: '-', sortOrder: 1 },
      ])
      const all = await catalog.listFaqs()
      expect(all.map((f) => f.question)).toEqual(['A', 'B', 'C'])
      const refund = await catalog.listFaqs('取消退費')
      expect(refund.map((f) => f.question)).toEqual(['A', 'B'])
    })
  })
})
