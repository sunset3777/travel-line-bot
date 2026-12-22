import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Database } from '../db/client.js'
import { chatLogs, lineUsers, searchHistory } from '../db/schema.js'
import { openTestDatabase, resetTables, testDatabaseUrl } from '../test/db.js'
import { createChatStore, type ChatStore } from './chatStore.js'

const USER_ID = 'U1234567890abcdef'
const TODAY = '2026-12-22'
const NOW = new Date('2026-12-22T04:00:00.000Z')

describe.skipIf(!testDatabaseUrl)('createChatStore（整合測試）', () => {
  let db: Database
  let close: () => Promise<void>
  let chatStore: ChatStore

  beforeAll(async () => {
    ;({ db, close } = await openTestDatabase())
    chatStore = createChatStore(db)
  })
  afterAll(async () => close())
  beforeEach(async () => resetTables(db))

  function recordMessage(webhookEventId = 'event-1') {
    return chatStore.recordUserMessage({
      userId: USER_ID,
      webhookEventId,
      textMasked: '我的手機 [手機]',
    })
  }

  async function readLineUser() {
    const [lineUser] = await db.select().from(lineUsers).where(eq(lineUsers.userId, USER_ID))
    if (!lineUser) throw new Error('找不到 line_users')
    return lineUser
  }

  describe('recordUserMessage', () => {
    it('第一次傳訊息：建立旅客並寫入訊息，回傳訊息 id', async () => {
      const messageId = await recordMessage()

      const [saved] = await db.select().from(chatLogs)
      expect(saved).toMatchObject({ id: messageId, role: 'user', textMasked: '我的手機 [手機]' })
      expect(await db.$count(lineUsers)).toBe(1)
    })

    it('同一個事件重送：回傳 null，不會多一筆', async () => {
      await recordMessage()
      expect(await recordMessage()).toBeNull()
      expect(await db.$count(chatLogs)).toBe(1)
    })

    it('同一個事件同時送來兩次：只有一次成功', async () => {
      const messageIds = await Promise.all([recordMessage(), recordMessage()])
      expect(messageIds.filter((messageId) => messageId !== null)).toHaveLength(1)
    })

    it('同一位旅客傳第二則：不會覆蓋原本的狀態', async () => {
      await recordMessage('event-1')
      await chatStore.reserveDailyReply(USER_ID, TODAY, 30)
      await recordMessage('event-2')
      expect((await readLineUser()).dailyAiCount).toBe(1)
      expect(await db.$count(chatLogs)).toBe(2)
    })
  })

  describe('reserveDailyReply', () => {
    beforeEach(async () => void (await recordMessage()))

    it('未達上限可以用，達到上限就不行，次數也不再增加', async () => {
      expect(await chatStore.reserveDailyReply(USER_ID, TODAY, 2)).toBe(true)
      expect(await chatStore.reserveDailyReply(USER_ID, TODAY, 2)).toBe(true)
      expect(await chatStore.reserveDailyReply(USER_ID, TODAY, 2)).toBe(false)
      expect((await readLineUser()).dailyAiCount).toBe(2)
    })

    it('換一天就從 1 重新算', async () => {
      await chatStore.reserveDailyReply(USER_ID, TODAY, 1)
      expect(await chatStore.reserveDailyReply(USER_ID, '2026-12-23', 1)).toBe(true)
      expect(await readLineUser()).toMatchObject({
        dailyAiCount: 1,
        dailyCountDate: '2026-12-23',
      })
    })

    it('剩最後一次時同時來兩則：只有一則可以用', async () => {
      const results = await Promise.all([
        chatStore.reserveDailyReply(USER_ID, TODAY, 1),
        chatStore.reserveDailyReply(USER_ID, TODAY, 1),
      ])
      expect(results.filter(Boolean)).toHaveLength(1)
    })
  })

  describe('requestHandoff', () => {
    beforeEach(async () => void (await recordMessage()))

    it('第一次要求真人：改成等待真人並記下時間', async () => {
      expect(await chatStore.requestHandoff(USER_ID, NOW, 24)).toBe(true)
      expect(await readLineUser()).toMatchObject({
        mode: 'waiting_human',
        modeUpdatedAt: NOW,
        handoffRequestedAt: NOW,
      })
    })

    it('已經在等真人：不更新時間（不會重新排隊）', async () => {
      await chatStore.requestHandoff(USER_ID, NOW, 24)
      const oneHourLater = new Date('2026-12-22T05:00:00.000Z')
      expect(await chatStore.requestHandoff(USER_ID, oneHourLater, 24)).toBe(false)
      expect((await readLineUser()).handoffRequestedAt).toEqual(NOW)
    })

    it('上次的等待已超過時限：視為新的要求，時間更新', async () => {
      await chatStore.requestHandoff(USER_ID, NOW, 24)
      const nextDay = new Date('2026-12-23T04:00:00.000Z')
      expect(await chatStore.requestHandoff(USER_ID, nextDay, 24)).toBe(true)
      expect((await readLineUser()).handoffRequestedAt).toEqual(nextDay)
    })
  })

  describe('最近看過的團', () => {
    beforeEach(async () => void (await recordMessage()))

    it('存進去再讀出來，新的在前面', async () => {
      await chatStore.saveShownTours(USER_ID, [{ tourId: 'a', name: '北海道' }], NOW)
      await chatStore.saveShownTours(USER_ID, [{ tourId: 'b', name: '沖繩' }], NOW)
      const recentTours = await chatStore.listRecentTours(USER_ID, NOW)
      expect(recentTours.map((tour) => tour.name)).toEqual(['沖繩', '北海道'])
    })

    it('超過 30 天的不會讀出來；沒有這位旅客回空清單', async () => {
      await chatStore.saveShownTours(USER_ID, [{ tourId: 'a', name: '北海道' }], NOW)
      const later = new Date('2027-01-22T04:00:00.000Z')
      expect(await chatStore.listRecentTours(USER_ID, later)).toEqual([])
      expect(await chatStore.listRecentTours('U-not-exist', NOW)).toEqual([])
    })
  })

  it('recordSearch：存一筆搜尋條件', async () => {
    await recordMessage()
    await chatStore.recordSearch(USER_ID, { area: '歐洲', month: 1 })
    const [saved] = await db.select().from(searchHistory)
    expect(saved).toMatchObject({ userId: USER_ID, filter: { area: '歐洲', month: 1 } })
  })

  it('recordBotReply：記下回覆哪一則、送出結果與花費', async () => {
    const messageId = await recordMessage()
    await chatStore.recordBotReply({
      userId: USER_ID,
      inReplyToId: messageId!,
      textMasked: '幫你找到 2 團',
      replyStatus: 'replied',
      intent: 'search_tours',
      model: 'claude-haiku-5-5',
      inputTokens: 6000,
    })
    const [saved] = await db.select().from(chatLogs).where(eq(chatLogs.role, 'bot'))
    expect(saved).toMatchObject({
      inReplyToId: messageId,
      webhookEventId: null,
      replyStatus: 'replied',
      inputTokens: 6000,
      handedOff: false,
    })
  })
})
