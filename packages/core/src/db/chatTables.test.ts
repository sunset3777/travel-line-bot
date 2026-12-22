import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { openTestDatabase, resetTables, testDatabaseUrl } from '../test/db.js'
import type { Database } from './client.js'
import { chatLogs, lineUsers, searchHistory } from './schema.js'

// AI 問答用的三張表：line_users（旅客狀態）、search_history（搜尋紀錄）、chat_logs（對話紀錄）
// 規格：docs/specs/ai-qa.md「資料表」

const USER_ID = 'U1234567890abcdef'

describe.skipIf(!testDatabaseUrl)('AI 問答資料表（整合測試）', () => {
  let db: Database
  let close: () => Promise<void>

  beforeAll(async () => {
    ;({ db, close } = await openTestDatabase())
  })
  afterAll(async () => close())
  beforeEach(async () => resetTables(db))

  async function insertLineUser(userId = USER_ID) {
    const [lineUser] = await db.insert(lineUsers).values({ userId }).returning()
    if (!lineUser) throw new Error('新增 line_users 失敗')
    return lineUser
  }

  describe('line_users', () => {
    it('只給 userId 時用預設值：AI 模式、次數 0、沒有看過的團', async () => {
      const lineUser = await insertLineUser()

      expect(lineUser).toMatchObject({
        userId: USER_ID,
        mode: 'ai',
        handoffRequestedAt: null,
        recentTours: [],
        dailyAiCount: 0,
        dailyCountDate: null,
      })
      expect(lineUser.modeUpdatedAt).toBeInstanceOf(Date)
    })

    it('最近看過的團以 JSON 存取，日期維持字串', async () => {
      const recentTours = [
        { tourId: 't1', name: '北海道流冰 5 天', viewedAt: '2026-12-18T04:00:00.000Z' },
      ]
      await db.insert(lineUsers).values({ userId: USER_ID, recentTours })

      const [saved] = await db.select().from(lineUsers).where(eq(lineUsers.userId, USER_ID))
      expect(saved?.recentTours).toEqual(recentTours)
    })

    it('每日次數不可為負數', async () => {
      await expect(
        db.insert(lineUsers).values({ userId: USER_ID, dailyAiCount: -1 }),
      ).rejects.toThrow()
    })

    it('同一個 userId 不能新增兩次', async () => {
      await insertLineUser()
      await expect(insertLineUser()).rejects.toThrow()
    })
  })

  describe('search_history', () => {
    it('存驗證後的搜尋條件（JSON）', async () => {
      await insertLineUser()
      const filter = { area: '歐洲', month: 1, maxPrice: 100000 }
      await db.insert(searchHistory).values({ userId: USER_ID, filter })

      const [saved] = await db.select().from(searchHistory)
      expect(saved).toMatchObject({ userId: USER_ID, filter })
      expect(saved?.createdAt).toBeInstanceOf(Date)
    })

    it('userId 必須是已存在的 LINE 使用者', async () => {
      await expect(
        db.insert(searchHistory).values({ userId: 'U-not-exist', filter: {} }),
      ).rejects.toThrow()
    })
  })

  describe('chat_logs', () => {
    it('旅客訊息：預設不是轉真人、沒有丟掉說明、沒有工具呼叫', async () => {
      await insertLineUser()
      const [userMessage] = await db
        .insert(chatLogs)
        .values({
          userId: USER_ID,
          webhookEventId: 'event-1',
          role: 'user',
          textMasked: '我的手機 [手機]，1 月有歐洲團嗎？',
        })
        .returning()

      expect(userMessage).toMatchObject({
        handedOff: false,
        messageDropped: false,
        toolCalls: null,
        failure: null,
        replyStatus: null,
        inReplyToId: null,
      })
    })

    it('同一個 webhookEventId 只能寫一次（去重）', async () => {
      await insertLineUser()
      const userMessage = {
        userId: USER_ID,
        webhookEventId: 'event-1',
        role: 'user' as const,
        textMasked: '1 月有歐洲團嗎？',
      }
      await db.insert(chatLogs).values(userMessage)

      await expect(db.insert(chatLogs).values(userMessage)).rejects.toThrow()
    })

    it('旅客訊息一定要有 webhookEventId', async () => {
      await insertLineUser()
      await expect(
        db.insert(chatLogs).values({ userId: USER_ID, role: 'user', textMasked: '你好' }),
      ).rejects.toThrow()
    })

    it('Bot 回覆不能有 webhookEventId', async () => {
      await insertLineUser()
      await expect(
        db.insert(chatLogs).values({
          userId: USER_ID,
          webhookEventId: 'event-1',
          role: 'bot',
          textMasked: '幫你找到 2 團',
        }),
      ).rejects.toThrow()
    })

    it('Bot 回覆記錄回覆哪一則、失敗原因、工具呼叫與花費', async () => {
      await insertLineUser()
      const [userMessage] = await db
        .insert(chatLogs)
        .values({
          userId: USER_ID,
          webhookEventId: 'event-1',
          role: 'user',
          textMasked: '1 月有歐洲團嗎？',
        })
        .returning()
      const toolCalls = [{ name: 'search_tours', input: { area: '歐洲', month: 1 } }]

      const [botReply] = await db
        .insert(chatLogs)
        .values({
          userId: USER_ID,
          role: 'bot',
          inReplyToId: userMessage!.id,
          textMasked: '建議由專人確認',
          intent: 'search_tours',
          model: 'claude-haiku-5-5',
          replyStatus: 'replied',
          failure: 'unknown_tour_id',
          messageDropped: true,
          toolCalls,
          inputTokens: 6000,
          outputTokens: 800,
          cacheReadTokens: 4000,
          latencyMs: 3200,
        })
        .returning()

      expect(botReply).toMatchObject({
        inReplyToId: userMessage!.id,
        failure: 'unknown_tour_id',
        messageDropped: true,
        toolCalls,
      })
    })

    it('刪除 LINE 使用者時，搜尋紀錄和對話紀錄一起刪除', async () => {
      await insertLineUser()
      await db.insert(searchHistory).values({ userId: USER_ID, filter: { area: '歐洲' } })
      await db.insert(chatLogs).values({
        userId: USER_ID,
        webhookEventId: 'event-1',
        role: 'user',
        textMasked: '你好',
      })

      await db.delete(lineUsers).where(eq(lineUsers.userId, USER_ID))

      expect(await db.$count(searchHistory)).toBe(0)
      expect(await db.$count(chatLogs)).toBe(0)
    })
  })
})
