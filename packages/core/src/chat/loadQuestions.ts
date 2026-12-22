import { z } from 'zod'
import { createDatabase } from '../db/client.js'
import { listQuestionsSince, type RecentQuestion } from './recentQuestions.js'

/** 用 .env 的 DATABASE_URL 連線，取出 since 之後的問題，再關閉連線 */
export async function loadQuestions(since: Date): Promise<RecentQuestion[]> {
  const url = z.url({ error: '請在 .env 設定 DATABASE_URL' }).parse(process.env.DATABASE_URL)
  const { db, close } = createDatabase(url)
  try {
    return await listQuestionsSince(db, since)
  } finally {
    await close()
  }
}
