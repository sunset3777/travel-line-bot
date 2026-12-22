import { HTTPFetchError, type messagingApi } from '@line/bot-sdk'
import type { ReplyOutcome } from './handleAiJob.js'

// LINE Messaging API 包一層：只開放 Worker 和 Webhook 用到的三件事，測試時換成假的 client

export type LineClient = Pick<
  messagingApi.MessagingApiClient,
  'replyMessage' | 'pushMessage' | 'showLoadingAnimation'
>

// LINE 的限制：文字訊息一則最多 5000 字（UTF-16 單位），一次 Reply／Push 最多 5 則
const MAX_TEXT_LENGTH = 5000
const MAX_MESSAGES = 5
// 超過 5 則時，第 5 則改成這段提示（FAQ 答案等資料庫內容太長時才會發生）
export const TOO_LONG_TEXT = '內容太長，後面省略。需要完整說明請輸入『真人客服』。'

// 「輸入中」動畫顯示幾秒：對齊 AI 回覆總時限 20 秒（LINE 只接受 5 的倍數、最多 60）
const LOADING_SECONDS = 20

export function createLineMessaging(client: LineClient) {
  return {
    /** replyToken 失效（過期或用過）回 'expired'；其他錯誤照樣丟出 */
    async reply(replyToken: string, text: string): Promise<ReplyOutcome> {
      try {
        await client.replyMessage({ replyToken, messages: toTextMessages(text) })
        return 'sent'
      } catch (error) {
        if (isInvalidReplyToken(error)) return 'expired'
        throw error
      }
    },

    async push(userId: string, text: string): Promise<void> {
      await client.pushMessage({ to: userId, messages: toTextMessages(text) })
    },

    async showLoading(userId: string): Promise<void> {
      await client.showLoadingAnimation({ chatId: userId, loadingSeconds: LOADING_SECONDS })
    },
  }
}

export type LineMessaging = ReturnType<typeof createLineMessaging>

/**
 * 依 LINE 上限切成多則（Codex review：太長會整則被拒，旅客什麼都收不到）。
 * 用 Array.from 逐「字」處理，emoji 這種佔 2 個單位的字不會被切成兩半
 */
function toTextMessages(text: string): messagingApi.TextMessage[] {
  const chunks: string[] = []
  let current = ''
  for (const char of Array.from(text)) {
    if (current.length + char.length > MAX_TEXT_LENGTH) {
      chunks.push(current)
      current = ''
    }
    current += char
  }
  chunks.push(current)

  const kept =
    chunks.length > MAX_MESSAGES ? [...chunks.slice(0, MAX_MESSAGES - 1), TOO_LONG_TEXT] : chunks
  return kept.map((chunk) => ({ type: 'text', text: chunk }))
}

// LINE 對失效的 replyToken 回 400，body 是 {"message":"Invalid reply token"}
function isInvalidReplyToken(error: unknown): boolean {
  return (
    error instanceof HTTPFetchError &&
    error.status === 400 &&
    error.body.includes('Invalid reply token')
  )
}
