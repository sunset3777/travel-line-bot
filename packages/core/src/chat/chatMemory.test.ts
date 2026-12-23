import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Database } from '../db/client.js'
import { chatLogs, lineUsers, searchHistory } from '../db/schema.js'
import { openTestDatabase, resetTables, testDatabaseUrl } from '../test/db.js'
import { createChatStore, type ChatStore } from './chatStore.js'
import { subtractDays, subtractHours } from './timeWindow.js'

const USER_ID = 'U-guest'
const OTHER_USER_ID = 'U-other'
const NOW = new Date('2026-12-22T04:00:00.000Z')

type ChatLogInsert = typeof chatLogs.$inferInsert

describe.skipIf(!testDatabaseUrl)('對話記憶的讀取（整合測試）', () => {
  let db: Database
  let close: () => Promise<void>
  let chatStore: ChatStore
  let eventCount = 0

  beforeAll(async () => {
    ;({ db, close } = await openTestDatabase())
    chatStore = createChatStore(db)
  })
  afterAll(async () => close())
  beforeEach(async () => {
    await resetTables(db)
    await db.insert(lineUsers).values([{ userId: USER_ID }, { userId: OTHER_USER_ID }])
  })

  async function insertUserMessage(
    text: string,
    createdAt: Date,
    overrides: Partial<ChatLogInsert> = {},
  ): Promise<string> {
    eventCount += 1
    const [saved] = await db
      .insert(chatLogs)
      .values({
        userId: USER_ID,
        role: 'user',
        webhookEventId: `event-${eventCount}`,
        textMasked: text,
        createdAt,
        ...overrides,
      })
      .returning({ id: chatLogs.id })
    if (!saved) throw new Error('新增訊息失敗')
    return saved.id
  }

  async function insertBotReply(
    text: string,
    createdAt: Date,
    overrides: Partial<ChatLogInsert> = {},
  ) {
    await db.insert(chatLogs).values({
      userId: USER_ID,
      role: 'bot',
      textMasked: text,
      intent: 'search_tours',
      replyStatus: 'replied',
      createdAt,
      ...overrides,
    })
  }

  describe('listRecentMessages', () => {
    it('由舊到新列出旅客和 Bot 的訊息，不含現在這一則', async () => {
      await insertUserMessage('有歐洲團嗎？', subtractHours(NOW, 3))
      await insertBotReply('幫您找到 2 團', subtractHours(NOW, 2))
      const currentMessageId = await insertUserMessage('那第二團呢？', subtractHours(NOW, 1))

      expect(await chatStore.listRecentMessages(USER_ID, currentMessageId, NOW)).toEqual([
        { role: 'user', text: '有歐洲團嗎？', intent: null },
        { role: 'bot', text: '幫您找到 2 團', intent: 'search_tours' },
      ])
    })

    it('最多 20 則，留最新的', async () => {
      for (let hoursAgo = 25; hoursAgo >= 1; hoursAgo--) {
        await insertUserMessage(`${hoursAgo} 小時前`, subtractHours(NOW, hoursAgo))
      }
      const currentMessageId = await insertUserMessage('現在', NOW)

      const messages = await chatStore.listRecentMessages(USER_ID, currentMessageId, NOW)
      expect(messages).toHaveLength(20)
      expect(messages[0]?.text).toBe('20 小時前')
      expect(messages.at(-1)?.text).toBe('1 小時前')
    })

    it('剛好 7 天前的還算，超過 7 天的不算', async () => {
      await insertUserMessage('超過 7 天', new Date(subtractDays(NOW, 7).getTime() - 1))
      await insertUserMessage('剛好 7 天', subtractDays(NOW, 7))
      const currentMessageId = await insertUserMessage('現在', NOW)

      const messages = await chatStore.listRecentMessages(USER_ID, currentMessageId, NOW)
      expect(messages.map((message) => message.text)).toEqual(['剛好 7 天'])
    })

    it('不會讀到別的旅客的對話', async () => {
      await insertUserMessage('別人的訊息', subtractHours(NOW, 1), { userId: OTHER_USER_ID })
      const currentMessageId = await insertUserMessage('現在', NOW)

      expect(await chatStore.listRecentMessages(USER_ID, currentMessageId, NOW)).toEqual([])
    })

    it('Bot 回覆只留「旅客有收到、而且回答成功」的', async () => {
      await insertBotReply('用 Push 送達', subtractHours(NOW, 6), { replyStatus: 'pushed' })
      await insertBotReply('沒送到', subtractHours(NOW, 5), { replyStatus: 'undelivered' })
      await insertBotReply('送出失敗', subtractHours(NOW, 4), { replyStatus: 'failed' })
      await insertBotReply('系統忙碌中', subtractHours(NOW, 3), {
        intent: null,
        failure: 'timeout',
      })
      const currentMessageId = await insertUserMessage('現在', NOW)

      const messages = await chatStore.listRecentMessages(USER_ID, currentMessageId, NOW)
      expect(messages.map((message) => message.text)).toEqual(['用 Push 送達'])
    })
  })

  describe('listRecentSearches', () => {
    async function insertSearch(area: string, createdAt: Date, userId = USER_ID) {
      await db.insert(searchHistory).values({ userId, filter: { area }, createdAt })
    }

    it('新的在前，附上搜尋時間，最多 10 筆', async () => {
      for (let hoursAgo = 12; hoursAgo >= 1; hoursAgo--) {
        await insertSearch(`${hoursAgo} 小時前`, subtractHours(NOW, hoursAgo))
      }

      const searches = await chatStore.listRecentSearches(USER_ID, NOW)
      expect(searches).toHaveLength(10)
      expect(searches[0]).toEqual({
        filter: { area: '1 小時前' },
        searchedAt: subtractHours(NOW, 1),
      })
      expect(searches.at(-1)?.filter).toEqual({ area: '10 小時前' })
    })

    it('剛好 30 天前的還算，超過 30 天和別的旅客的不算', async () => {
      await insertSearch('超過 30 天', new Date(subtractDays(NOW, 30).getTime() - 1))
      await insertSearch('剛好 30 天', subtractDays(NOW, 30))
      await insertSearch('別人的搜尋', NOW, OTHER_USER_ID)

      const searches = await chatStore.listRecentSearches(USER_ID, NOW)
      expect(searches.map((search) => search.filter)).toEqual([{ area: '剛好 30 天' }])
    })
  })
})
