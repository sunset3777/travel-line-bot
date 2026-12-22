import type { webhook } from '@line/bot-sdk'
import type { AiJob } from '../ai/handleAiJob.js'

/**
 * 判斷這個 LINE 事件要不要交給 AI，要的話轉成佇列工作。純函式，方便測試。
 * 只處理一對一聊天的文字訊息；群組、貼圖、加好友等回傳 null，照舊由 buildReply 處理。
 */
export function toAiJob(event: webhook.Event, receivedAt: number): AiJob | null {
  if (event.type !== 'message' || event.message.type !== 'text') return null
  if (event.source?.type !== 'user' || !event.source.userId) return null
  if (event.message.text.trim() === '' || !event.replyToken) return null

  return {
    webhookEventId: event.webhookEventId,
    userId: event.source.userId,
    text: event.message.text,
    replyToken: event.replyToken,
    receivedAt,
  }
}
