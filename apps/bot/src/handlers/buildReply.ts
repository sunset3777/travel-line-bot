import type { messagingApi, webhook } from '@line/bot-sdk'
import { TRIAL_NOTICE, WELCOME_TEXT } from '@travel/llm'

/**
 * 決定要怎麼回覆一個 LINE 事件。
 * 這是純函式（不呼叫任何 API），所以很好寫測試。
 * 回傳 null 代表這個事件不需要回覆。
 */
export function buildReply(event: webhook.Event): messagingApi.Message[] | null {
  // 加好友（包含封鎖後解除）：歡迎訊息＋試用須知
  if (event.type === 'follow') {
    return [
      { type: 'text', text: WELCOME_TEXT },
      { type: 'text', text: TRIAL_NOTICE },
    ]
  }

  // 一對一的文字訊息交給 AI（toAiJob → 佇列 → Worker），不會走到這裡
  // 其他事件（貼圖、圖片、postback、群組訊息…）先不處理
  return null
}

/** 取出事件的 replyToken；沒有 replyToken 的事件（例如 unfollow）回傳 undefined */
export function getReplyToken(event: webhook.Event): string | undefined {
  return 'replyToken' in event ? event.replyToken : undefined
}
