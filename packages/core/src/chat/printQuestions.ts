import { z } from 'zod'
import { createDatabase } from '../db/client.js'
import { formatQuestionReport, parseReportOptions, type ReportOptions } from './questionReport.js'
import { listQuestionsSince } from './recentQuestions.js'
import { subtractDays } from './timeWindow.js'

// pnpm questions：列出旅客最近問的問題（只讀資料）。規格：docs/specs/recent-questions.md

async function printQuestions(options: ReportOptions): Promise<void> {
  const url = z.url({ error: '請在 .env 設定 DATABASE_URL' }).parse(process.env.DATABASE_URL)
  const { db, close } = createDatabase(url)
  try {
    const questions = await listQuestionsSince(db, subtractDays(new Date(), options.days))
    console.log(formatQuestionReport(questions, options))
  } finally {
    await close()
  }
}

/** 找出最底層的原因：Drizzle 會把資料庫錯誤包在 cause 裡 */
function rootCause(error: unknown): unknown {
  return error instanceof Error && error.cause !== undefined ? rootCause(error.cause) : error
}

try {
  await printQuestions(parseReportOptions(process.argv.slice(2)))
} catch (error) {
  const cause = rootCause(error)
  const isDatabaseOffline =
    cause instanceof Error && 'code' in cause && cause.code === 'ECONNREFUSED'
  if (isDatabaseOffline) {
    console.error('連不上資料庫。請先開啟 Docker Desktop，再執行 pnpm db:up')
  } else {
    console.error(cause instanceof Error ? cause.message : cause)
  }
  process.exitCode = 1
}
