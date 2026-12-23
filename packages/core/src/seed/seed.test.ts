import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Database } from '../db/client.js'
import { faqs, itineraryDays, tourDepartures, tours } from '../db/schema.js'
import { createCatalog } from '../queries/catalog.js'
import { findDestinationProblems } from '../tours/findDestinationProblems.js'
import { openTestDatabase, testDatabaseUrl } from '../test/db.js'
import { seedFaqs } from './data/faqs.js'
import { seedTours } from './data/tours.js'
import { buildSeedRows, seedDatabase } from './seed.js'

const TODAY = '2026-11-24'

describe('範例資料', () => {
  it('已發布的行程 20 團、FAQ 10–15 題', () => {
    expect(seedTours.filter((t) => t.status !== 'draft')).toHaveLength(20)
    expect(seedFaqs.length).toBeGreaterThanOrEqual(10)
    expect(seedFaqs.length).toBeLessThanOrEqual(15)
  })

  it('通過格式檢查，slug 不重複', () => {
    const rows = buildSeedRows(TODAY)
    const slugs = rows.tours.map((t) => t.slug)
    expect(new Set(slugs).size).toBe(slugs.length)
  })

  it('有測邊界用的資料：全部額滿、含已取消梯次、草稿', () => {
    expect(seedTours.some((t) => t.departures.every((d) => d.status === 'full'))).toBe(true)
    expect(seedTours.some((t) => t.departures.some((d) => d.status === 'cancelled'))).toBe(true)
    expect(seedTours.some((t) => t.status === 'draft')).toBe(true)
  })

  it('梯次日期從今天往後推，回程日 = 出發日 + 天數 - 1', () => {
    const rows = buildSeedRows(TODAY)
    const hokkaido = rows.tours.find((t) => t.slug === 'japan-hokkaido-drift-ice-5d')!
    expect(hokkaido.departures[0]).toMatchObject({
      departDate: '2026-12-24',
      returnDate: '2026-12-28',
    })
  })

  it('全部標成範例資料', () => {
    const rows = buildSeedRows(TODAY)
    expect(rows.tours.every((t) => t.tour.isSample)).toBe(true)
    expect(rows.faqs.every((f) => f.isSample)).toBe(true)
  })

  it.each(seedTours.filter((tour) => tour.status !== 'draft'))(
    '$name：會去的地方跟每日行程對得上',
    (tour) => {
      expect(findDestinationProblems(tour)).toEqual([])
    },
  )

  it('格式錯誤時報錯', () => {
    const broken = [{ ...seedTours[0]!, days: 99 }]
    expect(() => buildSeedRows(TODAY, broken)).toThrow()
  })
})

describe.skipIf(!testDatabaseUrl)('seedDatabase（整合測試）', () => {
  let db: Database
  let close: () => Promise<void>

  beforeAll(async () => {
    ;({ db, close } = await openTestDatabase())
  })
  afterAll(async () => close())

  it('寫入資料，重複執行結果相同', async () => {
    await seedDatabase(db, TODAY)
    await seedDatabase(db, TODAY)

    expect(await db.$count(tours)).toBe(seedTours.length)
    expect(await db.$count(faqs)).toBe(seedFaqs.length)
    expect(await db.$count(itineraryDays)).toBe(seedTours.reduce((n, t) => n + t.days, 0))
    expect(await db.$count(tourDepartures)).toBe(
      seedTours.reduce((n, t) => n + t.departures.length, 0),
    )
  })

  it('seed 後查得到行程，查不到草稿與額滿團', async () => {
    await seedDatabase(db, TODAY)
    const catalog = createCatalog(db, { today: () => TODAY })
    const found = await catalog.searchTours({ limit: 20 })
    const slugs = found.map((t) => t.slug)
    expect(slugs).toContain('japan-hokkaido-drift-ice-5d')
    expect(slugs).not.toContain('europe-italy-draft')
    expect(slugs).not.toContain('korea-seoul-ski-5d')

    // 只記一個國家、地區時查不到的地方
    const slugsAt = async (place: string) =>
      (await catalog.searchTours({ place })).map((t) => t.slug)
    expect(await slugsAt('東京')).toEqual(['japan-tokyo-fuji-karuizawa-5d'])
    expect(await slugsAt('德國')).toEqual(['europe-swiss-germany-10d'])
    expect(await slugsAt('花蓮')).toEqual(['taiwan-hualien-taitung-3d'])
    expect(await slugsAt('基隆')).toEqual([])

    const europe = await catalog.searchTours({ area: '歐洲' })
    expect(europe.map((t) => t.slug)).toContain('europe-swiss-germany-10d')
    expect(europe.every((t) => t.area === '歐洲')).toBe(true)
  })
})
