import { describe, expect, it, vi } from 'vitest'
import type { TourFilterInput } from '@travel/core'
import {
  createToolSession,
  NOTHING_FOUND_HINT,
  TAGS_IGNORED_HINT,
  toolDefinitions,
  type ToolDependencies,
  type ToolSession,
} from './tools.js'
import { makeTourDetail, makeTourSummary } from './test/fixtures.js'

const TOUR_ID = '11111111-1111-4111-8111-111111111111'

// 假的 catalog：依 month 回不同結果，記錄被怎麼呼叫
function setup(toursByMonth: Record<string, string[]> = {}) {
  const searchTours = vi.fn(async (filter: TourFilterInput) => {
    const ids = filter.month ? (toursByMonth[filter.month] ?? []) : ['t-any']
    return ids.map((id) => makeTourSummary({ id }))
  })
  const getTourDetail = vi.fn(async (id: string) =>
    id === TOUR_ID ? makeTourDetail({ id: TOUR_ID }) : null,
  )
  const recordSearch = vi.fn(async () => {})
  const dependencies: ToolDependencies = {
    catalog: { searchTours, getTourDetail },
    today: '2026-12-10',
    recordSearch,
  }
  return {
    session: createToolSession(dependencies),
    searchTours,
    getTourDetail,
    recordSearch,
  }
}

describe('toolDefinitions', () => {
  it('三個工具，參數 schema 都是 object 且不接受多的欄位', () => {
    expect(toolDefinitions.map((tool) => tool.name)).toEqual([
      'search_tours',
      'get_tour_detail',
      'request_human',
    ])
    for (const tool of toolDefinitions) {
      expect(tool.input_schema.type).toBe('object')
      expect(tool.input_schema.additionalProperties).toBe(false)
    }
  })

  it('search_tours 的 month 是 1～12 的整數（不讓 AI 傳年份）', () => {
    expect(toolDefinitions[0]?.input_schema).toMatchObject({
      properties: { month: { type: 'integer', minimum: 1, maximum: 12 } },
    })
  })

  it('search_tours 有 period（今年／明年），沒有 year：年份不讓 AI 自己算', () => {
    const properties = toolDefinitions[0]?.input_schema.properties
    expect(properties).toMatchObject({
      period: { enum: ['this_year', 'next_year'], description: expect.stringContaining('明年') },
    })
    expect(properties).not.toHaveProperty('year')
  })

  it('search_tours 的地點只有 area 和 place：國家、地區、城市都從地點清單選，不分欄位猜', () => {
    const properties = toolDefinitions[0]?.input_schema.properties
    expect(properties).toMatchObject({
      area: { description: expect.stringContaining('歐洲') },
      place: { description: expect.stringMatching(/地點清單.*沒有/) },
    })
    expect(properties).not.toHaveProperty('country')
    expect(properties).not.toHaveProperty('region')
  })

  it('search_tours 的 promoOnly 有說明：旅客會說打折、特價，且不能用 tags 查', () => {
    const properties = toolDefinitions[0]?.input_schema.properties
    expect(properties).toMatchObject({
      promoOnly: { type: 'boolean', description: expect.stringMatching(/打折.*tags/) },
    })
  })

  it('search_tours 加了說明後，空字串仍視為沒填', async () => {
    const { session, searchTours } = setup()

    await session.runTool('search_tours', { area: '歐洲', place: '' })

    expect(searchTours).toHaveBeenCalledWith({ area: '歐洲' })
  })
})

describe('search_tours', () => {
  it('有月份：今年、明年各查一次，只回有結果的那組並標年月', async () => {
    const { session, searchTours } = setup({ '2027-03': ['t-mar'] })

    const outcome = await session.runTool('search_tours', { area: '歐洲', month: 3 })

    // 3 月今年已過 → 只查明年
    expect(searchTours).toHaveBeenCalledTimes(1)
    expect(searchTours).toHaveBeenCalledWith({ area: '歐洲', month: '2027-03' })
    expect(outcome.isError).toBe(false)
    const body = JSON.parse(outcome.content)
    expect(body.groups).toHaveLength(1)
    expect(body.groups[0].yearMonth).toBe('2027-03')
    expect(body.groups[0].tours[0].id).toBe('T1')
  })

  it('今年、明年都有結果 → 兩組都回', async () => {
    const { session, searchTours } = setup({ '2026-12': ['t-a'], '2027-12': ['t-b'] })

    const outcome = await session.runTool('search_tours', { month: 12 })

    expect(searchTours).toHaveBeenCalledTimes(2)
    const body = JSON.parse(outcome.content)
    expect(body.groups.map((group: { yearMonth: string }) => group.yearMonth)).toEqual([
      '2026-12',
      '2027-12',
    ])
  })

  it('都沒有結果 → groups 是空的，但查過的年月要記下來（數字檢查用）', async () => {
    const { session } = setup()

    const outcome = await session.runTool('search_tours', { month: 1 })

    expect(JSON.parse(outcome.content).groups).toEqual([])
    expect(JSON.parse(outcome.content).hint).toBe(NOTHING_FOUND_HINT)
    expect(session.toolResults.searchedYearMonths).toEqual(['2027-01'])
  })

  it('標籤查不到 → 拿掉標籤、保留其他條件再查一次，並告訴 AI（eval：「瑞士冰河列車」的標籤其實是「景觀列車」）', async () => {
    const { session, searchTours, recordSearch } = setup()
    searchTours.mockResolvedValueOnce([])

    const outcome = await session.runTool('search_tours', { place: '瑞士', tags: ['冰河列車'] })

    expect(searchTours).toHaveBeenCalledTimes(2)
    expect(searchTours).toHaveBeenLastCalledWith({ place: '瑞士' })
    const body = JSON.parse(outcome.content)
    expect(body.groups[0].tours[0].id).toBe('T1')
    expect(body.hint).toBe(TAGS_IGNORED_HINT)
    // 放寬後查到的團也要記住，AI 才能介紹、再查細節
    expect(session.toolResults.tours.map((tour) => tour.id)).toEqual(['t-any'])
    // 搜尋紀錄存 AI 原本的參數，只寫一次
    expect(recordSearch).toHaveBeenCalledTimes(1)
    expect(recordSearch).toHaveBeenCalledWith({ place: '瑞士', tags: ['冰河列車'] })
  })

  it('標籤查得到 → 不重查，沒有 hint', async () => {
    const { session, searchTours } = setup()

    const outcome = await session.runTool('search_tours', { tags: ['溫泉'] })

    expect(searchTours).toHaveBeenCalledTimes(1)
    expect(JSON.parse(outcome.content)).not.toHaveProperty('hint')
  })

  it('兩個候選年月只要有一個查得到標籤 → 不重查', async () => {
    const { session, searchTours } = setup({ '2027-12': ['t-dec'] })

    await session.runTool('search_tours', { month: 12, tags: ['溫泉'] })

    expect(searchTours).toHaveBeenCalledTimes(2)
  })

  it('拿掉標籤還是查不到 → 回「沒有」，月份條件照舊，查過的年月不重複記', async () => {
    const { session, searchTours } = setup()

    const outcome = await session.runTool('search_tours', { month: 1, tags: ['溫泉'] })

    expect(searchTours).toHaveBeenLastCalledWith({ month: '2027-01' })
    expect(JSON.parse(outcome.content)).toEqual({ groups: [], hint: NOTHING_FOUND_HINT })
    expect(session.toolResults.searchedYearMonths).toEqual(['2027-01'])
  })

  it('空的 tags 等於沒填 → 查不到也不重查', async () => {
    const { session, searchTours } = setup()
    searchTours.mockResolvedValueOnce([])

    await session.runTool('search_tours', { place: '南極', tags: [] })

    expect(searchTours).toHaveBeenCalledTimes(1)
  })

  it('period next_year：程式換算成明年，查一次整年，組上標 year（實測「明年有哪些歐洲團」）', async () => {
    const { session, searchTours } = setup()

    const outcome = await session.runTool('search_tours', { area: '歐洲', period: 'next_year' })

    expect(searchTours).toHaveBeenCalledTimes(1)
    expect(searchTours).toHaveBeenCalledWith({ area: '歐洲', year: 2027 })
    const body = JSON.parse(outcome.content)
    expect(body.groups).toEqual([
      { yearMonth: null, year: 2027, tours: [expect.objectContaining({ id: 'T1' })] },
    ])
    expect(session.toolResults.searchedYears).toEqual([2027])
  })

  it('period this_year：換算成今年', async () => {
    const { session, searchTours } = setup()

    await session.runTool('search_tours', { period: 'this_year' })

    expect(searchTours).toHaveBeenCalledWith({ year: 2026 })
    expect(session.toolResults.searchedYears).toEqual([2026])
  })

  it('period＋月份：只查那一年的那個月（明年 3 月 → 2027-03，不再猜今年或明年）', async () => {
    const { session, searchTours } = setup({ '2027-12': ['t-dec'] })

    const outcome = await session.runTool('search_tours', { month: 12, period: 'next_year' })

    // 沒有 period 時 12 月會查 2026-12 和 2027-12；指定明年就只查 2027-12
    expect(searchTours).toHaveBeenCalledTimes(1)
    expect(searchTours).toHaveBeenCalledWith({ month: '2027-12' })
    expect(JSON.parse(outcome.content).groups[0].yearMonth).toBe('2027-12')
    expect(session.toolResults.searchedYearMonths).toEqual(['2027-12'])
  })

  it('AI 自己傳 year：參數錯誤（年份只能由程式換算）', async () => {
    const { session, searchTours } = setup()

    const outcome = await session.runTool('search_tours', { year: 2027 })

    expect(outcome.isError).toBe(true)
    expect(searchTours).not.toHaveBeenCalled()
  })

  it('沒有月份 → 查一次，yearMonth 是 null', async () => {
    const { session, searchTours } = setup()

    const outcome = await session.runTool('search_tours', { place: '日本' })

    expect(searchTours).toHaveBeenCalledWith({ place: '日本' })
    expect(JSON.parse(outcome.content).groups[0].yearMonth).toBeNull()
  })

  it('給 AI 的行程依最近一梯出發日排好，跟旅客看到的清單同一個順序（實測開頭和清單順序不同）', async () => {
    const { session, searchTours } = setup()
    const makeDeparture = (departDate: string) => ({
      id: `dep-${departDate}`,
      departDate,
      price: 39900,
      seatsLeft: 6,
    })
    // 資料庫把熱門團排最前面：北海道 1/22 排在東京 1/6 前面
    searchTours.mockResolvedValueOnce([
      makeTourSummary({ id: 'hokkaido', isHot: true, nextDeparture: makeDeparture('2027-01-22') }),
      makeTourSummary({ id: 'tokyo', nextDeparture: makeDeparture('2027-01-06') }),
      makeTourSummary({ id: 'osaka', nextDeparture: makeDeparture('2027-01-20') }),
    ])

    const outcome = await session.runTool('search_tours', { place: '日本' })

    const toursForModel: { id: string; nextDepartDate: string }[] = JSON.parse(outcome.content)
      .groups[0].tours
    expect(toursForModel.map((tour) => tour.nextDepartDate)).toEqual([
      '2027-01-06',
      '2027-01-20',
      '2027-01-22',
    ])
    // 短編號也照同一個順序編：T1 就是清單的第一團
    expect(toursForModel.map((tour) => tour.id)).toEqual(['T1', 'T2', 'T3'])
  })

  it('promoOnly 傳給查詢，結果標出哪團有優惠（實測「最近打折的行程」答沒有）', async () => {
    const { session, searchTours, recordSearch } = setup()
    searchTours.mockResolvedValueOnce([makeTourSummary({ id: 't-promo', isPromo: true })])

    const outcome = await session.runTool('search_tours', { promoOnly: true })

    expect(searchTours).toHaveBeenCalledWith({ promoOnly: true })
    expect(recordSearch).toHaveBeenCalledWith({ promoOnly: true })
    expect(JSON.parse(outcome.content).groups[0].tours[0]).toMatchObject({
      id: 'T1',
      isPromo: true,
    })
  })

  it('同一團今年、明年同月都有梯次 → toolResults 只留今年那筆（日期和價格來自同一筆）', async () => {
    const { session } = setup({ '2026-12': ['t-same'], '2027-12': ['t-same'] })

    const outcome = await session.runTool('search_tours', { month: 12 })

    // 給 AI 看的結果兩組都有
    expect(JSON.parse(outcome.content).groups).toHaveLength(2)
    // 組字用的資料只留第一筆
    expect(session.toolResults.tours.map((tour) => tour.id)).toEqual(['t-same'])
    expect(session.toolResults.searchedYearMonths).toEqual(['2026-12', '2027-12'])
  })

  it('查到的行程累積到 toolResults（同一團不重複）', async () => {
    const { session } = setup()

    await session.runTool('search_tours', { place: '日本' })
    await session.runTool('search_tours', { area: '亞洲' })

    expect(session.toolResults.tours.map((tour) => tour.id)).toEqual(['t-any'])
  })

  it('驗證通過就寫搜尋紀錄，存的是 AI 傳的參數（月份是數字）', async () => {
    const { session, recordSearch } = setup()

    await session.runTool('search_tours', { area: '歐洲', month: 3 })

    expect(recordSearch).toHaveBeenCalledWith({ area: '歐洲', month: 3 })
  })

  it.each([
    ['月份超出範圍', { month: 13 }],
    ['AI 自己帶年份', { month: '2027-03' }],
    ['多了不認識的欄位', { area: '歐洲', year: 2027 }],
    ['價格是負數', { maxPrice: -1 }],
  ])('參數錯誤（%s）→ 回錯誤給 AI，不查資料、不寫紀錄、不丟例外', async (_label, input) => {
    const { session, searchTours, recordSearch } = setup()

    const outcome = await session.runTool('search_tours', input)

    expect(outcome.isError).toBe(true)
    expect(outcome.content).toContain('參數錯誤')
    expect(searchTours).not.toHaveBeenCalled()
    expect(recordSearch).not.toHaveBeenCalled()
  })
})

describe('get_tour_detail', () => {
  it('找到 → 回細節，並累積到 toolResults.details', async () => {
    const { session } = setup()

    const outcome = await session.runTool('get_tour_detail', {
      tourId: session.tourCodes.codeFor(TOUR_ID),
    })

    expect(outcome.isError).toBe(false)
    expect(JSON.parse(outcome.content).id).toBe('T1')
    expect(session.toolResults.details.map((detail) => detail.id)).toEqual([TOUR_ID])
  })

  it('細節也標出有沒有優惠（旅客問「這團有打折嗎」）', async () => {
    const { session, getTourDetail } = setup()
    getTourDetail.mockResolvedValueOnce(makeTourDetail({ id: TOUR_ID, isPromo: true }))

    const outcome = await session.runTool('get_tour_detail', {
      tourId: session.tourCodes.codeFor(TOUR_ID),
    })

    expect(JSON.parse(outcome.content).isPromo).toBe(true)
  })

  it.each([
    ['編號對到的團已經下架', (session: ToolSession) => session.tourCodes.codeFor('removed-tour')],
    ['沒給過 AI 的編號', () => 'T99'],
  ])('找不到（%s）→ 告訴 AI 找不到（不是錯誤）', async (_label, getTourCode) => {
    const { session } = setup()

    const outcome = await session.runTool('get_tour_detail', { tourId: getTourCode(session) })

    expect(outcome.isError).toBe(false)
    expect(JSON.parse(outcome.content)).toEqual({ found: false })
    expect(session.toolResults.details).toEqual([])
  })

  it.each(['北歐極光', '27900', TOUR_ID])(
    'tourId 不是短編號（%s）→ 參數錯誤，不查資料',
    async (tourId) => {
      const { session, getTourDetail } = setup()

      const outcome = await session.runTool('get_tour_detail', { tourId })

      expect(outcome.isError).toBe(true)
      expect(getTourDetail).not.toHaveBeenCalled()
    },
  )
})

describe('request_human', () => {
  it('只記下原因，不寫資料庫（AI 沒有寫入能力）', async () => {
    const { session } = setup()
    expect(session.handoffReason()).toBeNull()

    const outcome = await session.runTool('request_human', { reason: '詢問取消費用' })

    expect(outcome.isError).toBe(false)
    expect(session.handoffReason()).toBe('詢問取消費用')
  })

  it('reason 超過 100 字 → 參數錯誤，不記錄', async () => {
    const { session } = setup()

    const outcome = await session.runTool('request_human', { reason: '很'.repeat(101) })

    expect(outcome.isError).toBe(true)
    expect(session.handoffReason()).toBeNull()
  })
})

it('不認識的工具 → 回錯誤給 AI', async () => {
  const { session } = setup()

  const outcome = await session.runTool('search_faq', {})

  expect(outcome).toEqual({ content: '沒有這個工具：search_faq', isError: true })
})
