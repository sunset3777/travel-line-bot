import { z } from 'zod'
import { createDatabase } from '../db/client.js'
import { describeError } from '../db/describeError.js'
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

try {
  await printQuestions(parseReportOptions(process.argv.slice(2)))
} catch (error) {
  console.error(describeError(error))
  process.exitCode = 1
}
