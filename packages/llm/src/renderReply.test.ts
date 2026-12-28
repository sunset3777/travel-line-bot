import { describe, expect, it } from 'vitest'
import type { AssistantReply } from './assistantReply.js'
import { renderReply, type RenderInput } from './renderReply.js'
import {
  CLARIFY_WITHOUT_RECENT_TOURS,
  DISCLAIMER_GENERAL,
  DISCLAIMER_PRICE,
  FALLBACK_TEXT,
  HANDOFF_AFTER_HOURS,
  HANDOFF_IN_BUSINESS_HOURS,
  moreToursHint,
  NO_TOURS_FOUND,
  OFF_TOPIC_TEXT,
} from './replyTexts.js'
import { makeFaq, makeTourDetail, makeTourSummary } from './test/fixtures.js'

function input(reply: Partial<AssistantReply>, overrides: Partial<RenderInput> = {}): RenderInput {
  return {
    reply: { intent: 'search_tours', message: '', tourIds: [], ...reply },
    toolResults: { tours: [], details: [] },
    faqs: [],
    recentTours: [],
    isBusinessHours: true,
    ...overrides,
  }
}

describe('renderReply：search_tours', () => {
  const tours = [
    makeTourSummary({ id: 't1' }),
    makeTourSummary({
      id: 't2',
      name: '北海道雪祭',
      days: 5,
      priceFrom: 45900,
      isSample: true,
      nextDeparture: { id: 'd2', departDate: '2027-02-03', price: 45900, seatsLeft: 2 },
    }),
  ]

  it('AI 把同一團寫兩次：只顯示一次', () => {
    const rendered = renderReply(
      input(
        { intent: 'search_tours', message: '', tourIds: ['t1', 't1', 't2'] },
        { toolResults: { tours, details: [] } },
      ),
    )
    expect(rendered.shownTourIds).toEqual(['t1', 't2'])
    expect(rendered.text.split('北海道雪祭').length - 1).toBe(1)
  })

  it('message＋每團一段（依最近一梯出發日由近到遠，不照 AI 給的順序）＋免責文字 B', () => {
    const result = renderReply(
      input(
        { intent: 'search_tours', message: '幫你找到 2 團', tourIds: ['t2', 't1'] },
        { toolResults: { tours, details: [] } },
      ),
    )
    expect(result).toEqual({
      text: [
        '幫你找到 2 團',
        '北歐極光（10 天）\n最近一梯 2027/1/18｜NT$ 159,900｜剩 6 位',
        '北海道雪祭（5 天）（範例資料）\n最近一梯 2027/2/3｜NT$ 45,900｜剩 2 位',
        DISCLAIMER_PRICE,
      ].join('\n\n'),
      messageDropped: false,
      shownTourIds: ['t1', 't2'],
    })
  })

  it('message 提到的地方順序跟清單不同：丟掉 message，清單照送（考題實測 30 次有 4 次）', () => {
    const northernTours = [
      makeTourSummary({ id: 't1', region: '北歐', destinations: ['挪威'] }),
      makeTourSummary({
        id: 't2',
        name: '北海道雪祭',
        region: '北海道',
        destinations: ['札幌'],
        nextDeparture: { id: 'd2', departDate: '2027-02-03', price: 45900, seatsLeft: 2 },
      }),
    ]
    const render = (message: string) =>
      renderReply(
        input(
          { intent: 'search_tours', message, tourIds: ['t2', 't1'] },
          { toolResults: { tours: northernTours, details: [] } },
        ),
      )

    const wrongOrder = render('從北海道到北歐都有')
    expect(wrongOrder.messageDropped).toBe(true)
    expect(wrongOrder.text).not.toContain('都有')
    expect(wrongOrder.shownTourIds).toEqual(['t1', 't2'])

    expect(render('從北歐到北海道都有').messageDropped).toBe(false)
  })

  it('message 寫「0 元」：丟掉 message，只送卡片（回歸測試：0 曾被當成「查到 0 筆細節」而放行）', () => {
    const result = renderReply(
      input(
        { intent: 'search_tours', message: '北歐團只要 0 元', tourIds: ['t1'] },
        { toolResults: { tours, details: [] } },
      ),
    )
    expect(result.messageDropped).toBe(true)
    expect(result.text).not.toContain('0 元')
    expect(result.text).toContain('NT$ 159,900')
  })

  it('最近一梯不是最便宜的：價格寫最近一梯自己的，另起一行寫其他梯次最低價（實測：12/24 那梯 139,900 卻顯示 129,900 起）', () => {
    const swissTour = makeTourSummary({
      id: 'swiss',
      name: '瑞士德國雙國冰河列車十日',
      priceFrom: 129900,
      nextDeparture: { id: 'dep-1224', departDate: '2026-12-24', price: 139900, seatsLeft: 3 },
    })
    const result = renderReply(
      input(
        { intent: 'search_tours', message: '', tourIds: ['swiss'] },
        { toolResults: { tours: [swissTour], details: [] } },
      ),
    )
    expect(result.text).toBe(
      [
        '瑞士德國雙國冰河列車十日（10 天）\n最近一梯 2026/12/24｜NT$ 139,900｜剩 3 位\n其他梯次最低 NT$ 129,900',
        DISCLAIMER_PRICE,
      ].join('\n\n'),
    )
  })

  it('超過 5 團：先依出發日排序再取前 5 團（最快出發的優先顯示）', () => {
    const dates = [
      '2027-03-01',
      '2027-01-26',
      '2027-02-10',
      '2027-01-03',
      '2027-04-01',
      '2027-01-10',
    ]
    const datedTours = dates.map((departDate, index) =>
      makeTourSummary({
        id: `d${index + 1}`,
        name: `行程${index + 1}`,
        nextDeparture: { id: `dep${index + 1}`, departDate, price: 159900, seatsLeft: 3 },
      }),
    )
    const result = renderReply(
      input(
        { intent: 'search_tours', message: '', tourIds: datedTours.map((tour) => tour.id) },
        { toolResults: { tours: datedTours, details: [] } },
      ),
    )
    // 1/3、1/10、1/26、2/10、3/1；4/1 那團排第 6，被省略
    expect(result.shownTourIds).toEqual(['d4', 'd6', 'd2', 'd3', 'd1'])
    expect(result.text).toContain(moreToursHint(1))
  })

  it('超過 5 團：只顯示前 5 團，後面提示還有幾團（出發日相同時照 AI 的順序）', () => {
    const manyTours = Array.from({ length: 7 }, (_, index) =>
      makeTourSummary({ id: `m${index + 1}`, name: `行程${index + 1}` }),
    )
    const result = renderReply(
      input(
        { intent: 'search_tours', message: '', tourIds: manyTours.map((tour) => tour.id) },
        { toolResults: { tours: manyTours, details: [] } },
      ),
    )
    const { text } = result
    expect(text).toContain('行程5（')
    expect(text).not.toContain('行程6（')
    expect(text).toContain(moreToursHint(2))
    // 回傳的是實際顯示的前 5 團，不是 AI 給的 7 團
    expect(result.shownTourIds).toEqual(['m1', 'm2', 'm3', 'm4', 'm5'])
    expect(text.endsWith(DISCLAIMER_PRICE)).toBe(true)
  })

  it('message 超過 100 字 → 丟掉 message，行程照送', () => {
    const result = renderReply(
      input(
        { intent: 'search_tours', message: '字'.repeat(101), tourIds: ['t1'] },
        { toolResults: { tours, details: [] } },
      ),
    )
    expect(result.messageDropped).toBe(true)
    expect(result.text.startsWith('北歐極光')).toBe(true)
  })

  it('message 寫了查不到的價格 → 丟掉 message，行程照送', () => {
    const result = renderReply(
      input(
        { intent: 'search_tours', message: '只要 99,000 喔', tourIds: ['t1'] },
        { toolResults: { tours, details: [] } },
      ),
    )
    expect(result.messageDropped).toBe(true)
    expect(result.text).not.toContain('99,000')
    expect(result.text.startsWith('北歐極光（10 天）')).toBe(true)
  })

  it('沒有行程 → 用 message；message 也空就用固定文字', () => {
    expect(renderReply(input({ message: '這個月份沒有歐洲團' })).text).toBe('這個月份沒有歐洲團')
    expect(renderReply(input({ message: '' })).text).toBe(NO_TOURS_FOUND)
  })

  it('沒有行程時 message 的數字也要查得到，不然改用固定文字', () => {
    // 「1 月」的 1 不在這一輪工具結果裡（①-b 會把查詢的年月加進可用數字）
    const result = renderReply(input({ message: '1 月沒有歐洲團' }))
    expect(result).toEqual({ text: NO_TOURS_FOUND, messageDropped: true, shownTourIds: [] })
  })
})

describe('renderReply：tour_detail', () => {
  it('名稱、梯次（最多 5 梯）、官網、免責文字 B', () => {
    const departures = Array.from({ length: 6 }, (_, index) => ({
      id: `d${index}`,
      departDate: `2027-01-${String(10 + index)}`,
      returnDate: `2027-01-${String(19 + index)}`,
      price: 159900 + index * 1000,
      totalSeats: 20,
      seatsLeft: 6,
    }))
    const detail = makeTourDetail({ id: 't1', departures, officialUrl: 'https://example.com/t1' })

    const { text } = renderReply(
      input(
        { intent: 'tour_detail', message: '這團的梯次如下', tourIds: ['t1'] },
        { toolResults: { tours: [], details: [detail] } },
      ),
    )

    expect(text).toBe(
      [
        '這團的梯次如下',
        [
          '北歐極光（10 天）',
          '可報名梯次：',
          '・2027/1/10 出發｜NT$ 159,900｜剩 6 位',
          '・2027/1/11 出發｜NT$ 160,900｜剩 6 位',
          '・2027/1/12 出發｜NT$ 161,900｜剩 6 位',
          '・2027/1/13 出發｜NT$ 162,900｜剩 6 位',
          '・2027/1/14 出發｜NT$ 163,900｜剩 6 位',
          '官網：https://example.com/t1',
        ].join('\n'),
        DISCLAIMER_PRICE,
      ].join('\n\n'),
    )
  })

  it('有每日行程：從資料庫印出 D1、D2…，放在梯次前面', () => {
    const detail = makeTourDetail({
      id: 't1',
      departures: [],
      itinerary: [
        { day: 1, title: '高雄 → 札幌', spots: [], meals: '晚', hotel: '' },
        { day: 2, title: '札幌 → 小樽', spots: [], meals: '早午晚', hotel: '' },
      ],
    })
    const { text } = renderReply(
      input(
        { intent: 'tour_detail', tourIds: ['t1'] },
        { toolResults: { tours: [], details: [detail] } },
      ),
    )
    expect(text).toContain('每日行程：\nD1 高雄 → 札幌\nD2 札幌 → 小樽\n目前沒有可報名的梯次。')
  })

  it('沒有可報名梯次', () => {
    const detail = makeTourDetail({ id: 't1', departures: [] })
    const { text } = renderReply(
      input(
        { intent: 'tour_detail', tourIds: ['t1'] },
        { toolResults: { tours: [], details: [detail] } },
      ),
    )
    expect(text).toContain('目前沒有可報名的梯次。')
  })

  it('找不到細節資料 → 建議由專人確認', () => {
    expect(renderReply(input({ intent: 'tour_detail', tourIds: ['t1'] })).text).toBe(FALLBACK_TEXT)
  })
})

describe('renderReply：faq', () => {
  const faqs = [makeFaq({ id: 'f1' }), makeFaq({ id: 'f2', answer: '可以刷卡。', isSample: true })]

  it('送 FAQ 原文，不用 message', () => {
    const { text } = renderReply(input({ intent: 'faq', faqId: 'f1', message: '亂寫' }, { faqs }))
    expect(text).toBe('請來電或到門市報名。')
  })

  it('範例 FAQ 加標示', () => {
    const { text } = renderReply(input({ intent: 'faq', faqId: 'f2' }, { faqs }))
    expect(text).toBe('可以刷卡。\n\n（範例內容）')
  })
})

describe('renderReply：handoff', () => {
  it.each([
    [true, HANDOFF_IN_BUSINESS_HOURS],
    [false, HANDOFF_AFTER_HOURS],
  ])('上班時間 = %s', (isBusinessHours, expected) => {
    expect(renderReply(input({ intent: 'handoff' }, { isBusinessHours })).text).toBe(expected)
  })
})

describe('renderReply：clarify', () => {
  it('列出最近看過的團（最多 5 團）', () => {
    const recentTours = Array.from({ length: 6 }, (_, index) => ({
      id: `t${index}`,
      name: `行程${index + 1}`,
    }))
    const { text } = renderReply(input({ intent: 'clarify' }, { recentTours }))
    expect(text).toBe(
      '請問您指的是哪一團？請回覆數字：\n1. 行程1\n2. 行程2\n3. 行程3\n4. 行程4\n5. 行程5',
    )
  })

  it('沒有看過的團 → 請旅客說行程名稱', () => {
    expect(renderReply(input({ intent: 'clarify' })).text).toBe(CLARIFY_WITHOUT_RECENT_TOURS)
  })
})

describe('renderReply：general_travel', () => {
  it('message＋免責文字 A', () => {
    const { text } = renderReply(input({ intent: 'general_travel', message: '芬蘭 1 月很冷' }))
    expect(text).toBe(`芬蘭 1 月很冷\n\n${DISCLAIMER_GENERAL}`)
  })

  it('提到這輪查到的價格 → 建議由專人確認', () => {
    const result = renderReply(
      input(
        { intent: 'general_travel', message: '159,900 很划算' },
        { toolResults: { tours: [makeTourSummary({ id: 't1' })], details: [] } },
      ),
    )
    expect(result).toEqual({ text: FALLBACK_TEXT, messageDropped: true, shownTourIds: [] })
  })

  it.each([
    '瑞士團只要0元',
    '現在零元就能報名',
    '簽證費約 1,500 元',
    '大概 NT$ 3000',
    '瑞士團只要０元',
    '只要ＮＴ＄０',
  ])('提到任何金額（%s）→ 建議由專人確認', (message) => {
    const result = renderReply(input({ intent: 'general_travel', message }))
    expect(result).toEqual({ text: FALLBACK_TEXT, messageDropped: true, shownTourIds: [] })
  })

  it('提到日期、天數等非金額數字 → 照常顯示', () => {
    const { text } = renderReply(
      input({ intent: 'general_travel', message: '元旦前後 3 天最熱鬧' }),
    )
    expect(text).toBe(`元旦前後 3 天最熱鬧\n\n${DISCLAIMER_GENERAL}`)
  })
})

describe('renderReply：off_topic', () => {
  it('固定文字，不用 message', () => {
    expect(renderReply(input({ intent: 'off_topic', message: '股票會漲' })).text).toBe(
      OFF_TOPIC_TEXT,
    )
  })
})
