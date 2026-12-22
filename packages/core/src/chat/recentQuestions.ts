import { and, asc, eq, gte } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { Database } from '../db/client.js'
import { chatLogs } from '../db/schema.js'

type ChatLog = typeof chatLogs.$inferSelect

export type RecentQuestion = {
  userId: string
  // 遮罩後的文字（姓名、地址、市話不會遮）
  text: string
  askedAt: Date
  // null：找不到 Bot 的回覆（還在處理，或處理時出錯）
  reply:
    | (Pick<
        ChatLog,
        'replyStatus' | 'failure' | 'handedOff' | 'messageDropped' | 'intent' | 'toolCalls'
      > & { text: string })
    | null
}

/** 列出 since（包含）之後的旅客問題和 Bot 回覆的結果，由舊到新。規格：docs/specs/recent-questions.md */
export async function listQuestionsSince(db: Database, since: Date): Promise<RecentQuestion[]> {
  // 問題和回覆在同一張表，取別名才能自己 join 自己
  const botReplies = alias(chatLogs, 'bot_replies')
  return (
    db
      .select({
        userId: chatLogs.userId,
        text: chatLogs.textMasked,
        askedAt: chatLogs.createdAt,
        reply: {
          text: botReplies.textMasked,
          replyStatus: botReplies.replyStatus,
          failure: botReplies.failure,
          handedOff: botReplies.handedOff,
          messageDropped: botReplies.messageDropped,
          intent: botReplies.intent,
          toolCalls: botReplies.toolCalls,
        },
      })
      .from(chatLogs)
      // left join：沒有回覆的問題也要留著，那正是要注意的
      .leftJoin(botReplies, eq(botReplies.inReplyToId, chatLogs.id))
      .where(and(eq(chatLogs.role, 'user'), gte(chatLogs.createdAt, since)))
      .orderBy(asc(chatLogs.createdAt), asc(chatLogs.id))
  )
}
