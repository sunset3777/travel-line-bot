import type { webhook } from '@line/bot-sdk'
import { describe, expect, it } from 'vitest'
import { toAiJob } from './toAiJob.js'

const RECEIVED_AT = 1766376000000

const textEvent = {
  type: 'message',
  timestamp: 1766375999000,
  mode: 'active',
  webhookEventId: '01EVENT',
  deliveryContext: { isRedelivery: false },
  source: { type: 'user', userId: 'U123' },
  replyToken: 'token-1',
  message: { type: 'text', id: 'm1', quoteToken: 'q1', text: '1 月有日本團嗎？' },
} as webhook.Event

describe('toAiJob', () => {
  it('一對一聊天的文字訊息：轉成 AI 工作', () => {
    expect(toAiJob(textEvent, RECEIVED_AT)).toEqual({
      webhookEventId: '01EVENT',
      userId: 'U123',
      text: '1 月有日本團嗎？',
      replyToken: 'token-1',
      receivedAt: RECEIVED_AT,
    })
  })

  it('群組裡的訊息：不交給 AI（M3 只做一對一）', () => {
    const event = { ...textEvent, source: { type: 'group', groupId: 'G1', userId: 'U123' } }
    expect(toAiJob(event as webhook.Event, RECEIVED_AT)).toBeNull()
  })

  it('貼圖等非文字訊息：不交給 AI', () => {
    const event = {
      ...textEvent,
      message: { type: 'sticker', id: 'm2', quoteToken: 'q2', packageId: '1', stickerId: '1' },
    }
    expect(toAiJob(event as webhook.Event, RECEIVED_AT)).toBeNull()
  })

  it('只有空白的訊息：不交給 AI', () => {
    const event = {
      ...textEvent,
      message: { type: 'text', id: 'm3', quoteToken: 'q3', text: '  ' },
    }
    expect(toAiJob(event as webhook.Event, RECEIVED_AT)).toBeNull()
  })

  it('加好友等其他事件：不交給 AI', () => {
    const event = { ...textEvent, type: 'follow', follow: { isUnblocked: false } }
    expect(toAiJob(event as webhook.Event, RECEIVED_AT)).toBeNull()
  })
})
