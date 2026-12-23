import { and, desc, eq, gte, inArray, isNull, lt, lte, ne, or, sql } from 'drizzle-orm'
import type { Database } from '../db/client.js'
import { chatLogs, lineUsers, searchHistory, type RecentTour } from '../db/schema.js'
import { keepUnexpiredTours, mergeRecentTours } from './recentTours.js'
import { subtractDays, subtractHours } from './timeWindow.js'

// 給 AI 的對話記憶範圍（規格「對話記憶」）
const MAX_RECENT_MESSAGES = 20
const RECENT_MESSAGE_DAYS = 7
const MAX_RECENT_SEARCHES = 10
const RECENT_SEARCH_DAYS = 30

export type UserMessage = { userId: string; webhookEventId: string; textMasked: string }

// Bot 回覆：角色固定是 bot，而且一定要指出回覆哪一則、有沒有送達
export type BotReply = Omit<
  typeof chatLogs.$inferInsert,
  'id' | 'role' | 'webhookEventId' | 'createdAt' | 'inReplyToId' | 'replyStatus'
> & {
  inReplyToId: string
  replyStatus: NonNullable<(typeof chatLogs.$inferInsert)['replyStatus']>
}

// 之前的一則對話。text 是遮罩版；intent 只有 Bot 回覆才有
export type RecentMessage = Pick<typeof chatLogs.$inferSelect, 'role' | 'intent'> & { text: string }

export type RecentSearch = { filter: Record<string, unknown>; searchedAt: Date }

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

  /**
   * 最近 7 天、最多 20 則對話，由舊到新，不含現在這一則（currentMessageId）。
   * Bot 回覆只留旅客有收到、而且回答成功的：沒送到的旅客沒看過，「系統忙碌中」對理解對話沒幫助。
   */
  async function listRecentMessages(
    userId: string,
    currentMessageId: string,
    now: Date,
  ): Promise<RecentMessage[]> {
    const isAnsweredReply = and(
      inArray(chatLogs.replyStatus, ['replied', 'pushed']),
      isNull(chatLogs.failure),
    )
    const newestFirst = await db
      .select({ role: chatLogs.role, text: chatLogs.textMasked, intent: chatLogs.intent })
      .from(chatLogs)
      .where(
        and(
          eq(chatLogs.userId, userId),
          ne(chatLogs.id, currentMessageId),
          gte(chatLogs.createdAt, subtractDays(now, RECENT_MESSAGE_DAYS)),
          or(eq(chatLogs.role, 'user'), isAnsweredReply),
        ),
      )
      // 先由新到舊才能用 limit 留下最新的 20 則，最後再反轉成對話的順序
      .orderBy(desc(chatLogs.createdAt))
      .limit(MAX_RECENT_MESSAGES)
    return newestFirst.reverse()
  }

  /** 最近 30 天、最多 10 筆搜尋條件，新的在前 */
  async function listRecentSearches(userId: string, now: Date): Promise<RecentSearch[]> {
    return db
      .select({ filter: searchHistory.filter, searchedAt: searchHistory.createdAt })
      .from(searchHistory)
      .where(
        and(
          eq(searchHistory.userId, userId),
          gte(searchHistory.createdAt, subtractDays(now, RECENT_SEARCH_DAYS)),
        ),
      )
      .orderBy(desc(searchHistory.createdAt))
      .limit(MAX_RECENT_SEARCHES)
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
    listRecentMessages,
    listRecentSearches,
    saveShownTours,
    recordBotReply,
  }
}

export type ChatStore = ReturnType<typeof createChatStore>
