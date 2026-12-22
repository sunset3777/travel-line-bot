import { describeError } from '../db/describeError.js'
import { loadQuestions } from './loadQuestions.js'
import { formatQuestionReport, parseReportOptions } from './questionReport.js'
import { subtractDays } from './timeWindow.js'

// pnpm questions：列出旅客最近問的問題（只讀資料）。規格：docs/specs/recent-questions.md
try {
  const options = parseReportOptions(process.argv.slice(2))
  const questions = await loadQuestions(subtractDays(new Date(), options.days))
  console.log(formatQuestionReport(questions, options))
} catch (error) {
  console.error(describeError(error))
  process.exitCode = 1
}
