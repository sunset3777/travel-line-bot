import { describe, expect, it } from 'vitest'
import { checkAssistantReply, type ReplyCheckContext } from './assistantReply.js'

const context: ReplyCheckContext = {
  toolTourIds: new Set(['t1', 't2']),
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
    ['tourIds 超過 5 個', reply({ tourIds: ['1', '2', '3', '4', '5', '6'] })],
    ['message 超過 200 字', reply({ intent: 'general_travel', message: '字'.repeat(201) })],
  ])('%s → invalid_format', (_label, rawReply) => {
    expect(checkAssistantReply(rawReply, context)).toEqual({ ok: false, failure: 'invalid_format' })
  })

  it('非一般旅遊常識，message 超過 100 字 → message_too_long', () => {
    const result = checkAssistantReply(reply({ message: '字'.repeat(101) }), context)
    expect(result).toEqual({ ok: false, failure: 'message_too_long' })
  })

  it('一般旅遊常識可以到 200 字', () => {
    const result = checkAssistantReply(
      reply({ intent: 'general_travel', message: '字'.repeat(200), tourIds: [] }),
      context,
    )
    expect(result.ok).toBe(true)
  })

  it('tourIds 有這一輪沒查到的 ID → unknown_tour_id', () => {
    const result = checkAssistantReply(reply({ tourIds: ['t1', 't9'] }), context)
    expect(result).toEqual({ ok: false, failure: 'unknown_tour_id' })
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
