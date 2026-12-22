import { z } from 'zod'
import type { AiJob } from '../ai/handleAiJob.js'

// Webhook 內容在執行時先用 zod 驗證（Codex review）：簽章只證明是 LINE 送的，不保證欄位齊全。
// 只檢查 AI 工作要用的欄位，其他欄位不管（LINE 之後加欄位也不會壞）
const textMessageEventSchema = z.object({
  type: z.literal('message'),
  // 佇列 jobId 和 chat_logs 去重都靠它
  webhookEventId: z.string().min(1),
  replyToken: z.string().min(1),
  // 只做一對一聊天；群組、聊天室的 source.type 不是 user
  source: z.object({ type: z.literal('user'), userId: z.string().min(1) }),
  message: z.object({
    type: z.literal('text'),
    text: z.string().refine((text) => text.trim() !== '', '只有空白'),
  }),
})

/**
 * 判斷這個 LINE 事件要不要交給 AI，要的話轉成佇列工作。純函式，方便測試。
 * 驗證不過（群組、貼圖、加好友、欄位缺少）一律回傳 null，照舊由 buildReply 處理，不丟錯。
 */
export function toAiJob(event: unknown, receivedAt: number): AiJob | null {
  const parsed = textMessageEventSchema.safeParse(event)
  if (!parsed.success) return null

  const { webhookEventId, replyToken, source, message } = parsed.data
  return { webhookEventId, userId: source.userId, text: message.text, replyToken, receivedAt }
}
