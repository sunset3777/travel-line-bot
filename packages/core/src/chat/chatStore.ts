import { and, eq, lt, lte, ne, or, sql } from 'drizzle-orm'
import type { Database } from '../db/client.js'
import { chatLogs, lineUsers, searchHistory, type RecentTour } from '../db/schema.js'
import { keepUnexpiredTours, mergeRecentTours } from './recentTours.js'
import { subtractHours } from './timeWindow.js'

export type UserMessage = { userId: string; webhookEventId: string; textMasked: string }

// Bot 回覆：角色固定是 bot，而且一定要指出回覆哪一則、有沒有送達
export type BotReply = Omit<
  typeof chatLogs.$inferInsert,
  'id' | 'role' | 'webhookEventId' | 'createdAt' | 'inReplyToId' | 'replyStatus'
> & {
  inReplyToId: string
  replyStatus: NonNullable<(typeof chatLogs.$inferInsert)['replyStatus']>
}

// AI 問答的讀寫函式。Worker 只透過這裡存取 line_users、search_history、chat_logs
// 規格：docs/specs/ai-qa.md
export function createChatStore(db: Database) {
  /** 寫入旅客訊息，回傳訊息 id；同一個 LINE 事件已經寫過（重送）就回傳 null */
  async function recordUserMessage(message: UserMessage): Promise<string | null> {
    // 兩張表一起成功或一起失敗
    return db.transaction(async (transaction) => {
      await transaction
        .insert(lineUsers)
        .values({ userId: message.userId })
        .onConflictDoNothing({ target: lineUsers.userId })
      const [saved] = await transaction
        .insert(chatLogs)
        .values({ ...message, role: 'user' })
        .onConflictDoNothing({ target: chatLogs.webhookEventId })
        .returning({ id: chatLogs.id })
      return saved?.id ?? null
    })
  }

  /**
   * 用掉今天的一次 AI 回覆；已達上限回傳 false。
   * 「檢查」和「加 1」寫在同一個 UPDATE，兩則訊息同時進來也不會超過上限。
   */
  async function reserveDailyReply(
    userId: string,
    today: string,
    dailyLimit: number,
  ): Promise<boolean> {
    const isAnotherDay = sql`${lineUsers.dailyCountDate} is distinct from ${today}::date`
    const reserved = await db
      .update(lineUsers)
      .set({
        dailyAiCount: sql`case when ${isAnotherDay} then 1 else ${lineUsers.dailyAiCount} + 1 end`,
        dailyCountDate: today,
        updatedAt: sql`now()`,
      })
      .where(
        and(eq(lineUsers.userId, userId), or(isAnotherDay, lt(lineUsers.dailyAiCount, dailyLimit))),
      )
      .returning({ userId: lineUsers.userId })
    return reserved.length > 0
  }

  async function recordSearch(userId: string, filter: Record<string, unknown>): Promise<void> {
    await db.insert(searchHistory).values({ userId, filter })
  }

  /**
   * 改成等待真人，回傳是不是新的要求。
   * 已經在等就不更新時間（保留原本的排隊順序）；上次的等待超過時限則視為新的要求。
   */
  async function requestHandoff(
    userId: string,
    now: Date,
    waitingTimeoutHours: number,
  ): Promise<boolean> {
    const isNotWaiting = or(
      ne(lineUsers.mode, 'waiting_human'),
      lte(lineUsers.modeUpdatedAt, subtractHours(now, waitingTimeoutHours)),
    )
    const updated = await db
      .update(lineUsers)
      .set({
        mode: 'waiting_human',
        modeUpdatedAt: now,
        handoffRequestedAt: now,
        updatedAt: sql`now()`,
      })
      .where(and(eq(lineUsers.userId, userId), isNotWaiting))
      .returning({ userId: lineUsers.userId })
    return updated.length > 0
  }

  async function listRecentTours(userId: string, now: Date): Promise<RecentTour[]> {
    const [lineUser] = await db
      .select({ recentTours: lineUsers.recentTours })
      .from(lineUsers)
      .where(eq(lineUsers.userId, userId))
    return keepUnexpiredTours(lineUser?.recentTours ?? [], now)
  }

  /** 把這次實際顯示給旅客的團，加進「最近看過的團」 */
  async function saveShownTours(
    userId: string,
    shownTours: readonly { tourId: string; name: string }[],
    now: Date,
  ): Promise<void> {
    await db.transaction(async (transaction) => {
      // 先讀再寫：for update 鎖住這一列，避免同時寫入時互相蓋掉
      const [lineUser] = await transaction
        .select({ recentTours: lineUsers.recentTours })
        .from(lineUsers)
        .where(eq(lineUsers.userId, userId))
        .for('update')
      if (!lineUser) return
      await transaction
        .update(lineUsers)
        .set({
          recentTours: mergeRecentTours(lineUser.recentTours, shownTours, now),
          updatedAt: sql`now()`,
        })
        .where(eq(lineUsers.userId, userId))
    })
  }

  async function recordBotReply(reply: BotReply): Promise<void> {
    await db.insert(chatLogs).values({ ...reply, role: 'bot' })
  }

  return {
    recordUserMessage,
    reserveDailyReply,
    recordSearch,
    requestHandoff,
    listRecentTours,
    saveShownTours,
    recordBotReply,
  }
}

export type ChatStore = ReturnType<typeof createChatStore>
