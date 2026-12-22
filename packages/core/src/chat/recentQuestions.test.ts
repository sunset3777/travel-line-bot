import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Database } from '../db/client.js'
import { chatLogs, lineUsers } from '../db/schema.js'
import { openTestDatabase, resetTables, testDatabaseUrl } from '../test/db.js'
import { listQuestionsSince } from './recentQuestions.js'

const USER_ID = 'U1234567890abcdef'
const SINCE = new Date('2026-12-20T00:00:00.000Z')

describe.skipIf(!testDatabaseUrl)('listQuestionsSince（整合測試）', () => {
  let db: Database
  let close: () => Promise<void>

  beforeAll(async () => {
    ;({ db, close } = await openTestDatabase())
  })
  afterAll(async () => close())
  beforeEach(async () => {
    await resetTables(db)
    await db.insert(lineUsers).values({ userId: USER_ID })
  })

  async function insertQuestion(textMasked: string, askedAt: string): Promise<string> {
    const [question] = await db
      .insert(chatLogs)
      .values({
        userId: USER_ID,
        webhookEventId: `event-${textMasked}`,
        role: 'user',
        textMasked,
        createdAt: new Date(askedAt),
      })
      .returning({ id: chatLogs.id })
    if (!question) throw new Error('新增問題失敗')
    return question.id
  }

  it('把問題和 Bot 的回覆配成一組', async () => {
    const questionId = await insertQuestion('有歐洲團嗎', '2026-12-21T01:00:00Z')
    await db.insert(chatLogs).values({
      userId: USER_ID,
      role: 'bot',
      inReplyToId: questionId,
      textMasked: '目前沒有',
      replyStatus: 'undelivered',
      failure: 'timeout',
      handedOff: true,
      messageDropped: true,
      intent: 'search_tours',
      toolCalls: [{ name: 'search_tours', input: { area: '歐洲' } }],
    })

    expect(await listQuestionsSince(db, SINCE)).toEqual([
      {
        userId: USER_ID,
        text: '有歐洲團嗎',
        askedAt: new Date('2026-12-21T01:00:00Z'),
        reply: {
          text: '目前沒有',
          replyStatus: 'undelivered',
          failure: 'timeout',
          handedOff: true,
          messageDropped: true,
          intent: 'search_tours',
          toolCalls: [{ name: 'search_tours', input: { area: '歐洲' } }],
        },
      },
    ])
  })

  it('還沒有回覆的問題也要列出來，reply 是 null', async () => {
    await insertQuestion('在嗎', '2026-12-21T01:00:00Z')
    expect(await listQuestionsSince(db, SINCE)).toMatchObject([{ text: '在嗎', reply: null }])
  })

  it('只取期間內的（包含起點），由舊到新', async () => {
    await insertQuestion('較新', '2026-12-22T00:00:00Z')
    await insertQuestion('剛好在起點', '2026-12-20T00:00:00Z')
    await insertQuestion('太舊', '2026-12-19T23:59:59Z')

    const questions = await listQuestionsSince(db, SINCE)
    expect(questions.map((question) => question.text)).toEqual(['剛好在起點', '較新'])
  })
})
