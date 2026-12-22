import type { ToolCallLog } from '../db/schema.js'
import { findMarks, numberTravelers } from './questionReport.js'
import type { RecentQuestion } from './recentQuestions.js'

type ExportedQuestion = {
  traveler: string
  askedAt: string
  question: string
  marks: string[]
  botReply: string | null
  intent: string | null
  toolCalls: ToolCallLog[] | null
}

export type QuestionExport = { exportedAt: string; questions: ExportedQuestion[] }

/** 組出每日匯出的內容。不含 LINE 使用者 ID。規格：docs/specs/recent-questions.md「每日匯出」 */
export function buildQuestionExport(
  questions: readonly RecentQuestion[],
  exportedAt: Date,
): QuestionExport {
  const travelerNumbers = numberTravelers(questions)
  return {
    exportedAt: exportedAt.toISOString(),
    questions: questions.map((question) => ({
      traveler: `旅客 ${travelerNumbers.get(question.userId)}`,
      askedAt: question.askedAt.toISOString(),
      question: question.text,
      marks: findMarks(question).map((mark) => mark.label),
      botReply: question.reply?.text ?? null,
      intent: question.reply?.intent ?? null,
      toolCalls: question.reply?.toolCalls ?? null,
    })),
  }
}
