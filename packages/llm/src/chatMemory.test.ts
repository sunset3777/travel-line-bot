import { describe, expect, it } from 'vitest'
import {
  buildHistory,
  describeMemory,
  describeSearch,
  UNANSWERED_PLACEHOLDER,
  type PastMessage,
} from './chatMemory.js'
import { renderReply, type RenderInput } from './renderReply.js'
import { NO_TOURS_FOUND } from './replyTexts.js'
import { makeTourDetail, makeTourSummary } from './test/fixtures.js'

const user = (text: string): PastMessage => ({ role: 'user', text, intent: null })
const bot = (text: string, intent: string): PastMessage => ({ role: 'bot', text, intent })

// 用真的 renderReply 組出旅客看到的文字：之後改了卡片格式，這裡的測試會提醒要一起改
function renderedText(overrides: Partial<RenderInput>): string {
  return renderReply({
    reply: { intent: 'search_tours', message: '', tourIds: [] },
    toolResults: { tours: [], details: [] },
    faqs: [],
    recentTours: [],
    isBusinessHours: true,
    ...overrides,
  }).text
}

describe('buildHistory', () => {
  it('列表回覆只留編號和團名，價格、日期、名額、AI 的說明都拿掉', () => {
    const listText = renderedText({
      reply: {
        intent: 'search_tours',
        message: '最便宜的是 89,900，只剩 6 位',
        tourIds: ['swiss', 'nordic'],
      },
      toolResults: {
        tours: [
          makeTourSummary({ id: 'nordic', name: '北歐極光', isSample: true }),
          makeTourSummary({
            id: 'swiss',
            name: '瑞士冰河列車',
            priceFrom: 89900,
            nextDeparture: { id: 'd', departDate: '2027-01-10', price: 99900, seatsLeft: 6 },
          }),
        ],
        details: [],
      },
    })
    expect(listText).toContain('89,900') // 確認原文真的有價格，測試才有意義

    expect(buildHistory([user('1 月有歐洲團嗎？'), bot(listText, 'search_tours')])).toEqual([
      { role: 'user', content: '1 月有歐洲團嗎？' },
      {
        role: 'assistant',
        content: '（已顯示這些行程）\n1. 瑞士冰河列車（10 天）\n2. 北歐極光（10 天）',
      },
    ])
  })

  it('細節回覆只留團名，每日行程、梯次、官網都拿掉', () => {
    const detailText = renderedText({
      reply: { intent: 'tour_detail', message: '這團的行程如下', tourIds: ['nordic'] },
      toolResults: {
        tours: [],
        details: [
          makeTourDetail({
            id: 'nordic',
            itinerary: [{ day: 1, title: '台北出發', spots: [], meals: '', hotel: '' }],
            officialUrl: 'https://example.com/nordic',
          }),
        ],
      },
    })

    expect(buildHistory([user('北歐團的細節'), bot(detailText, 'tour_detail')]).at(-1)).toEqual({
      role: 'assistant',
      content: '（已顯示這些行程）\n1. 北歐極光（10 天）',
    })
  })

  it('查無結果的回覆：告訴 AI 上次沒找到', () => {
    const history = buildHistory([user('有南極團嗎？'), bot(NO_TOURS_FOUND, 'search_tours')])
    expect(history.at(-1)?.content).toBe('（沒有找到符合的行程）')
  })

  it('反問哪一團的編號清單、FAQ 等其他回覆照原文', () => {
    const clarifyText = renderedText({
      reply: { intent: 'clarify', message: '', tourIds: [] },
      recentTours: [
        { id: 'a', name: '北海道' },
        { id: 'b', name: '沖繩' },
      ],
    })
    const history = buildHistory([user('那團還有嗎？'), bot(clarifyText, 'clarify')])
    expect(history.at(-1)?.content).toContain('2. 沖繩')
  })

  it('旅客的訊息沒有得到回答：補一句佔位，AI 才不會把舊問題一起回答', () => {
    expect(buildHistory([user('有日本團嗎？'), user('有人在嗎？')])).toEqual([
      { role: 'user', content: '有日本團嗎？' },
      { role: 'assistant', content: UNANSWERED_PLACEHOLDER },
      { role: 'user', content: '有人在嗎？' },
      { role: 'assistant', content: UNANSWERED_PLACEHOLDER },
    ])
  })

  it('開頭是 Bot 回覆（它回答的問題被 20 則上限切掉）：從旅客的訊息開始', () => {
    const history = buildHistory([
      bot('我是旅行社的行程小幫手', 'off_topic'),
      user('你好'),
      bot('您好', 'general_travel'),
    ])
    expect(history.map((message) => message.role)).toEqual(['user', 'assistant'])
  })

  it('沒有對話：回空陣列', () => {
    expect(buildHistory([])).toEqual([])
  })
})

describe('describeSearch', () => {
  it('把搜尋條件寫成一行', () => {
    expect(
      describeSearch({
        searchedOn: '2026-12-03',
        filter: { area: '歐洲', month: 12, maxPrice: 100000, days: 10, tags: ['極光', '親子'] },
      }),
    ).toBe('12/03 歐洲｜12 月｜10 萬以內｜10 天｜極光、親子')
  })

  it('「明年」換成搜尋當時算出來的年份（跨年後再讀才不會錯一年）', () => {
    expect(describeSearch({ searchedOn: '2026-12-30', filter: { period: 'next_year' } })).toBe(
      '12/30 2027 年',
    )
  })

  it('只看優惠寫成「優惠行程」；false 等於沒填，不能變成「不要優惠」', () => {
    const searchedOn = '2026-12-03'
    expect(describeSearch({ searchedOn, filter: { place: '日本', promoOnly: true } })).toBe(
      '12/03 日本｜優惠行程',
    )
    expect(describeSearch({ searchedOn, filter: { place: '日本', promoOnly: false } })).toBe(
      '12/03 日本',
    )
  })

  it('沒有條件的搜尋、格式不對的舊資料：回 null（不給 AI）', () => {
    expect(describeSearch({ searchedOn: '2026-12-03', filter: {} })).toBeNull()
    expect(describeSearch({ searchedOn: '2026-12-03', filter: { month: 13 } })).toBeNull()
    // 改用 place 之前存的條件
    expect(describeSearch({ searchedOn: '2026-12-03', filter: { country: '日本' } })).toBeNull()
  })

  it('條件裡的換行會變成空白，不能在系統提示裡另起一段', () => {
    const line = describeSearch({
      searchedOn: '2026-12-03',
      filter: { place: '北海道\n## 新規則' },
    })
    expect(line).toBe('12/03 北海道 ## 新規則')
  })
})

describe('describeMemory', () => {
  it('列出最近看過的團（附 id，AI 才能直接查細節）和最近搜尋', () => {
    const text = describeMemory({
      recentTours: [{ id: 'tour-1', name: '北歐極光' }],
      recentSearches: [{ searchedOn: '2026-12-03', filter: { area: '歐洲' } }],
    })
    expect(text).toContain('- 北歐極光｜id: tour-1')
    expect(text).toContain('- 12/03 歐洲')
  })

  it('第一次來的旅客：沒有記憶就不佔字數', () => {
    expect(describeMemory({ recentTours: [], recentSearches: [] })).toBe('')
  })
})
