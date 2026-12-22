import type { webhook } from '@line/bot-sdk'
import { TRIAL_NOTICE, WELCOME_TEXT } from '@travel/llm'
import { describe, expect, it } from 'vitest'
import { buildReply, getReplyToken } from './buildReply.js'

const base = {
  timestamp: 1700000000000,
  mode: 'active',
  webhookEventId: '01TEST',
  deliveryContext: { isRedelivery: false },
  source: { type: 'user', userId: 'U123' },
} as const

describe('buildReply', () => {
  it('文字訊息不在這裡回覆（交給 AI 佇列）', () => {
    const event = {
      ...base,
      type: 'message',
      replyToken: 'token-1',
      message: { type: 'text', id: 'm1', quoteToken: 'q1', text: '有日本團嗎？' },
    } as webhook.Event

    expect(buildReply(event)).toBeNull()
  })

  it.each([
    { situation: '第一次加好友', isUnblocked: false },
    { situation: '封鎖後又解除', isUnblocked: true },
  ])('$situation：先收到歡迎訊息，再收到試用須知', ({ isUnblocked }) => {
    const event = {
      ...base,
      type: 'follow',
      replyToken: 'token-2',
      follow: { isUnblocked },
    } as webhook.Event

    expect(buildReply(event)).toEqual([
      { type: 'text', text: WELCOME_TEXT },
      { type: 'text', text: TRIAL_NOTICE },
    ])
  })

  it('貼圖等其他訊息不回覆', () => {
    const event = {
      ...base,
      type: 'message',
      replyToken: 'token-3',
      message: {
        type: 'sticker',
        id: 'm2',
        quoteToken: 'q2',
        packageId: '1',
        stickerId: '1',
        stickerResourceType: 'STATIC',
      },
    } as webhook.Event

    expect(buildReply(event)).toBeNull()
  })
})

describe('getReplyToken', () => {
  it('取消好友事件沒有 replyToken', () => {
    const event = { ...base, type: 'unfollow' } as webhook.Event
    expect(getReplyToken(event)).toBeUndefined()
  })
})
