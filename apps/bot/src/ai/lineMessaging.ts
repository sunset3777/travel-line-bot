import { HTTPFetchError, type messagingApi } from '@line/bot-sdk'
import type { ReplyOutcome } from './handleAiJob.js'

// LINE Messaging API 包一層：只開放 Worker 和 Webhook 用到的三件事，測試時換成假的 client

export type LineClient = Pick<
  messagingApi.MessagingApiClient,
  'replyMessage' | 'pushMessage' | 'showLoadingAnimation'
>

// 「輸入中」動畫顯示幾秒：對齊 AI 回覆總時限 20 秒（LINE 只接受 5 的倍數、最多 60）
const LOADING_SECONDS = 20

export function createLineMessaging(client: LineClient) {
  return {
    /** replyToken 失效（過期或用過）回 'expired'；其他錯誤照樣丟出 */
    async reply(replyToken: string, text: string): Promise<ReplyOutcome> {
      try {
        await client.replyMessage({ replyToken, messages: [{ type: 'text', text }] })
        return 'sent'
      } catch (error) {
        if (isInvalidReplyToken(error)) return 'expired'
        throw error
      }
    },

    async push(userId: string, text: string): Promise<void> {
      await client.pushMessage({ to: userId, messages: [{ type: 'text', text }] })
    },

    async showLoading(userId: string): Promise<void> {
      await client.showLoadingAnimation({ chatId: userId, loadingSeconds: LOADING_SECONDS })
    },
  }
}

export type LineMessaging = ReturnType<typeof createLineMessaging>

// LINE 對失效的 replyToken 回 400，body 是 {"message":"Invalid reply token"}
function isInvalidReplyToken(error: unknown): boolean {
  return (
    error instanceof HTTPFetchError &&
    error.status === 400 &&
    error.body.includes('Invalid reply token')
  )
}
