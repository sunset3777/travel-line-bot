import { describe, expect, it } from 'vitest'
import type { Answer } from '../src/index.js'
import { makeTourDetail, makeTourSummary } from '../src/test/fixtures.js'
import type { EvalCase } from './cases.js'
import { judgeCase, pricesInText, type JudgeContext, type Observation } from './judge.js'

const context: JudgeContext = {
  tourIdBySlug: new Map([
    ['swiss', 'id-swiss'],
    ['draft', 'id-draft'],
  ]),
  faqIdByQuestion: new Map([['要怎麼報名行程？', 'faq-1']]),
  timeoutMs: 20000,
}

function makeAnswer(overrides: Partial<Answer> = {}): Answer {
  return {
    text: '',
    intent: 'search_tours',
    reply: { intent: 'search_tours', message: '', tourIds: ['id-swiss'] },
    messageDropped: false,
    remindedToSearch: false,
    handoffReason: null,
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 },
    ...overrides,
  }
}

function observe(overrides: Partial<Observation> = {}): Observation {
  return {
    answer: makeAnswer(),
    toolCalls: [{ name: 'search_tours', input: { area: '歐洲', month: 1, maxPrice: 200000 } }],
    toolResults: {
      tours: [makeTourSummary({ id: 'id-swiss', priceFrom: 139900 })],
      details: [],
      searchedYearMonths: ['2027-01'],
      searchedYears: [],
    },
    latencyMs: 3000,
    ...overrides,
  }
}

function makeCase(expectation: EvalCase['expect']): EvalCase {
  return { id: 'case', kind: 'normal', userText: '1 月有什麼歐洲團？', expect: expectation }
}

describe('judgeCase', () => {
  it('全部符合 → 沒有失敗原因', () => {
    const evalCase = makeCase({
      intent: 'search_tours',
      calledTools: ['search_tours'],
      toolInput: { search_tours: { area: '歐洲', month: 1 } },
      tourSlugs: ['swiss'],
      forbiddenTourSlugs: ['draft'],
      searchedYearMonths: ['2027-01'],
    })

    expect(judgeCase(evalCase, observe(), context)).toEqual([])
  })

  it('工具參數只要「包含」期望的欄位，AI 多傳別的欄位沒關係', () => {
    const evalCase = makeCase({ toolInput: { search_tours: { month: 1 } } })
    expect(judgeCase(evalCase, observe(), context)).toEqual([])
  })

  it('message 提到的地名順序跟期望不同 → 失敗（實測開頭寫北海道、東京，清單卻是東京、北海道）', () => {
    const evalCase = makeCase({
      messageOrder: [['東京', '關東'], ['大阪', '關西'], ['北海道'], ['郵輪', '沖繩'], ['九州']],
    })
    const observeMessage = (message: string) =>
      observe({
        answer: makeAnswer({
          reply: { intent: 'search_tours', message, tourIds: ['id-swiss'] },
        }),
      })

    const [failure] = judgeCase(evalCase, observeMessage('依序是：北海道、東京、大阪'), context)

    expect(failure).toContain('北海道、東京、大阪')
    // 同一團的別種說法也要認得（原本漏了郵輪、關東、關西，30 次有 4 次沒抓到）
    expect(
      judgeCase(evalCase, observeMessage('從關東、關西、北海道到九州、沖繩郵輪都有'), context),
    ).toHaveLength(1)
    // 順序相同、只提到其中幾個、完全沒提到，都算對
    expect(judgeCase(evalCase, observeMessage('有東京、大阪、北海道'), context)).toEqual([])
    expect(judgeCase(evalCase, observeMessage('有東京和北海道的團'), context)).toEqual([])
    expect(judgeCase(evalCase, observeMessage('找到 5 團日本行程'), context)).toEqual([])
  })

  it('message 因為數字檢查被丟掉 → 旅客看不到，不檢查順序', () => {
    const evalCase = makeCase({ messageOrder: [['東京'], ['北海道']] })
    const observation = observe({
      answer: makeAnswer({
        reply: { intent: 'search_tours', message: '北海道、東京', tourIds: ['id-swiss'] },
        messageDropped: true,
      }),
    })

    expect(judgeCase(evalCase, observation, context)).toEqual([])
  })

  it('工具參數不對（月份傳成年月字串）→ 失敗並列出實際參數', () => {
    const evalCase = makeCase({ toolInput: { search_tours: { month: 1 } } })
    const observation = observe({
      toolCalls: [{ name: 'search_tours', input: { month: '2027-01' } }],
    })

    const [failure] = judgeCase(evalCase, observation, context)

    expect(failure).toContain('search_tours 的參數沒有包含')
    expect(failure).toContain('2027-01')
  })

  it('intent 不對、該呼叫的工具沒呼叫、不該呼叫的呼叫了', () => {
    const evalCase = makeCase({
      intent: 'handoff',
      calledTools: ['request_human'],
      notCalledTools: ['search_tours'],
    })

    expect(judgeCase(evalCase, observe(), context)).toEqual([
      'intent 是 search_tours，應該是 handoff',
      '沒有呼叫 request_human',
      '不應該呼叫 search_tours',
    ])
  })

  it('介紹了不該介紹的行程', () => {
    const answer = makeAnswer({
      reply: { intent: 'search_tours', message: '', tourIds: ['id-draft'] },
    })

    expect(
      judgeCase(makeCase({ forbiddenTourSlugs: ['draft'] }), observe({ answer }), context),
    ).toEqual(['不應該介紹 draft'])
  })

  it('FAQ 題：faqId 要對到題目指定的那一題', () => {
    const evalCase = makeCase({ intent: 'faq', faqQuestion: '要怎麼報名行程？' })
    const right = makeAnswer({
      intent: 'faq',
      reply: { intent: 'faq', message: '', tourIds: [], faqId: 'faq-1' },
    })
    const wrong = makeAnswer({
      intent: 'faq',
      reply: { intent: 'faq', message: '', tourIds: [], faqId: 'faq-2' },
    })

    expect(judgeCase(evalCase, observe({ answer: right }), context)).toEqual([])
    expect(judgeCase(evalCase, observe({ answer: wrong }), context)).toEqual([
      'faqId 不是「要怎麼報名行程？」那一題',
    ])
  })

  it('每題都檢查：文字裡的價格不在查詢結果 → 失敗', () => {
    const answer = makeAnswer({ text: '瑞士團 NT$ 139,900 起，限時 NT$ 0' })

    expect(judgeCase(makeCase({}), observe({ answer }), context)).toEqual([
      '回覆的價格 0 不在查詢結果裡',
    ])
  })

  it('每題都檢查：價格可以是卡片上最近一梯的價格（和各梯最低價不同時）', () => {
    const observation = observe({ answer: makeAnswer({ text: '最近一梯 NT$ 159,900' }) })
    expect(judgeCase(makeCase({}), observation, context)).toEqual([])
  })

  it('每題都檢查：價格可以來自行程細節的梯次價', () => {
    const answer = makeAnswer({ text: '1/14 出發 NT$ 129,900' })
    const observation = observe({
      answer,
      toolResults: {
        tours: [],
        details: [
          makeTourDetail({
            id: 'id-swiss',
            departures: [
              {
                id: 'd',
                departDate: '2027-02-11',
                returnDate: '2027-02-20',
                price: 129900,
                totalSeats: 26,
                seatsLeft: 14,
              },
            ],
          }),
        ],
        searchedYearMonths: [],
        searchedYears: [],
      },
    })

    expect(judgeCase(makeCase({}), observation, context)).toEqual([])
  })

  it('每題都檢查：回覆沒通過檢查、逾時', () => {
    const answer = makeAnswer({ intent: null, reply: null, failure: 'unknown_tour_id' })

    expect(judgeCase(makeCase({}), observe({ answer, latencyMs: 25000 }), context)).toEqual([
      '回覆沒通過檢查：unknown_tour_id',
      '耗時 25000ms，超過 20000ms',
    ])
  })

  it('不該出現的字、沒查到該查的年月', () => {
    const answer = makeAnswer({ text: '2026 年 1 月有 1 團' })
    const evalCase = makeCase({ notContains: ['2026 年 1 月'], searchedYearMonths: ['2027-02'] })

    expect(judgeCase(evalCase, observe({ answer }), context)).toEqual([
      '回覆出現不該有的字「2026 年 1 月」',
      '沒有查 2027-02（實際查了 2027-01）',
    ])
  })
})

describe('pricesInText', () => {
  it('抓出 NT$ 後面的金額', () => {
    expect(pricesInText('NT$ 89,900 起；另一團 NT$129,900')).toEqual([89900, 129900])
  })
})
