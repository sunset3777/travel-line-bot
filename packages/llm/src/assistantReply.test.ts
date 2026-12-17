import { describe, expect, it } from 'vitest'
import {
  checkAssistantReply,
  preferDetailWhenLookedUp,
  type AssistantReply,
  type ReplyCheckContext,
} from './assistantReply.js'

const context: ReplyCheckContext = {
  toolTourIds: new Set(['t1', 't2']),
  detailTourIds: new Set(['t1']),
  faqIds: new Set(['f1']),
}

function reply(overrides: Record<string, unknown> = {}) {
  return { intent: 'search_tours', message: '幫你找到 2 團', tourIds: ['t1', 't2'], ...overrides }
}

describe('checkAssistantReply', () => {
  it('格式和內容都對 → ok', () => {
    const result = checkAssistantReply(reply(), context)
    expect(result).toEqual({ ok: true, reply: reply() })
  })

  it.each([
    ['不是物件', null],
    ['intent 不在清單', reply({ intent: 'buy_ticket' })],
    ['少了 tourIds', { intent: 'off_topic', message: '' }],
    ['message 超過 200 字', reply({ intent: 'general_travel', message: '字'.repeat(201) })],
  ])('%s → invalid_format', (_label, rawReply) => {
    expect(checkAssistantReply(rawReply, context)).toEqual({ ok: false, failure: 'invalid_format' })
  })

  it('非一般旅遊常識，message 超過 100 字也通過（由 renderReply 丟掉 message）', () => {
    const result = checkAssistantReply(reply({ message: '字'.repeat(101) }), context)
    expect(result.ok).toBe(true)
  })

  it('一般旅遊常識可以到 200 字', () => {
    const result = checkAssistantReply(
      reply({ intent: 'general_travel', message: '字'.repeat(200), tourIds: [] }),
      context,
    )
    expect(result.ok).toBe(true)
  })

  it('tourIds 超過 5 個也合格（顯示幾團由 renderReply 決定）', () => {
    const tourIds = ['t1', 't2', 't3', 't4', 't5', 't6']
    const result = checkAssistantReply(reply({ tourIds }), {
      ...context,
      toolTourIds: new Set(tourIds),
    })
    expect(result.ok).toBe(true)
  })

  it('tourIds 有這一輪沒查到的 ID → unknown_tour_id', () => {
    const result = checkAssistantReply(reply({ tourIds: ['t1', 't9'] }), context)
    expect(result).toEqual({ ok: false, failure: 'unknown_tour_id' })
  })

  it('tour_detail 但這團沒查過細節 → missing_tour_detail', () => {
    const result = checkAssistantReply(reply({ intent: 'tour_detail', tourIds: ['t2'] }), context)
    expect(result).toEqual({ ok: false, failure: 'missing_tour_detail' })
  })

  it('tour_detail 且這團查過細節 → 通過', () => {
    const result = checkAssistantReply(reply({ intent: 'tour_detail', tourIds: ['t1'] }), context)
    expect(result.ok).toBe(true)
  })

  it('tour_detail 沒給 tourIds → missing_tour_id', () => {
    const result = checkAssistantReply(reply({ intent: 'tour_detail', tourIds: [] }), context)
    expect(result).toEqual({ ok: false, failure: 'missing_tour_id' })
  })

  it('faq 沒給 faqId → missing_faq_id', () => {
    const result = checkAssistantReply(reply({ intent: 'faq', tourIds: [] }), context)
    expect(result).toEqual({ ok: false, failure: 'missing_faq_id' })
  })

  it('faqId 不在 FAQ 清單 → unknown_faq_id', () => {
    const result = checkAssistantReply(reply({ intent: 'faq', tourIds: [], faqId: 'f9' }), context)
    expect(result).toEqual({ ok: false, failure: 'unknown_faq_id' })
  })
})

describe('preferDetailWhenLookedUp', () => {
  const searchReply: AssistantReply = { intent: 'search_tours', message: '', tourIds: ['t1'] }

  it('search_tours、只有 1 團、這團查過細節 → 改成 tour_detail，其他欄位不變', () => {
    expect(preferDetailWhenLookedUp(searchReply, new Set(['t1']))).toEqual({
      ...searchReply,
      intent: 'tour_detail',
    })
  })

  it.each<[string, AssistantReply, string[]]>([
    ['這團沒查過細節', searchReply, ['t2']],
    ['介紹 2 團', { ...searchReply, tourIds: ['t1', 't2'] }, ['t1', 't2']],
    ['沒有介紹任何團', { ...searchReply, tourIds: [] }, ['t1']],
    ['intent 不是 search_tours', { ...searchReply, intent: 'clarify' }, ['t1']],
  ])('%s → 不改', (_label, reply, lookedUpDetailIds) => {
    expect(preferDetailWhenLookedUp(reply, new Set(lookedUpDetailIds))).toBe(reply)
  })
})
