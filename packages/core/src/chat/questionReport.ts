import { parseArgs } from 'node:util'
import { z } from 'zod'
import type { RecentQuestion } from './recentQuestions.js'

// pnpm questions 的參數與排版，全部是純函式。規格：docs/specs/recent-questions.md

const MAX_TEXT_LENGTH = 200

const reportOptionsSchema = z.object({
  days: z.coerce.number().int().min(1).max(180).default(7),
  limit: z.coerce.number().int().min(1).max(500).default(50),
  problems: z.boolean().default(false),
})

export type ReportOptions = z.infer<typeof reportOptionsSchema>

/** 解析命令列參數；不合格就丟出看得懂的錯誤 */
export function parseReportOptions(commandLineArgs: string[]): ReportOptions {
  const { values } = parseArgs({
    args: commandLineArgs,
    options: {
      days: { type: 'string' },
      limit: { type: 'string' },
      problems: { type: 'boolean' },
    },
  })
  const parsed = reportOptionsSchema.safeParse(values)
  if (!parsed.success) {
    const reasons = parsed.error.issues.map(
      (issue) => `--${issue.path.join('.')}：${issue.message}`,
    )
    throw new Error(`參數不正確\n${reasons.join('\n')}`)
  }
  return parsed.data
}

type MarkKind = 'failed' | 'no_reply' | 'handed_off' | 'message_dropped'
type Mark = { kind: MarkKind; label: string }

const MARK_NAMES: Record<MarkKind, string> = {
  failed: '回覆失敗',
  no_reply: '沒有回覆紀錄',
  handed_off: '轉真人',
  message_dropped: 'AI 說明被刪',
}

// failure 欄位的代碼由 Worker 和 packages/llm 寫入，之後可能增加；沒列到的直接印代碼
const FAILURE_REASONS: ReadonlyMap<string, string> = new Map([
  ['daily_limit', '個人每日次數用完'],
  ['global_limit', '全站每日次數用完'],
  ['timeout', '超過時間沒回答'],
  ['model_error', 'Claude API 出錯'],
  ['too_many_tool_rounds', 'AI 查太多次還沒答完'],
  ['model_stopped', 'AI 中途停止'],
  ['invalid_format', 'AI 回覆格式錯誤'],
  ['unknown_tour_id', 'AI 給了沒查過的行程'],
  ['missing_tour_id', 'AI 沒說是哪個行程'],
  ['missing_tour_detail', 'AI 沒查行程細節就回答'],
  ['missing_faq_id', 'AI 沒說是哪一題 FAQ'],
  ['unknown_faq_id', 'AI 給了不存在的 FAQ'],
  ['handoff_not_requested', 'AI 說要轉真人但沒有真的轉'],
])

export function findMarks({ reply }: RecentQuestion): Mark[] {
  if (reply === null) return [{ kind: 'no_reply', label: MARK_NAMES.no_reply }]

  const failureReasons: string[] = []
  if (reply.failure !== null) {
    failureReasons.push(FAILURE_REASONS.get(reply.failure) ?? reply.failure)
  }
  if (reply.replyStatus === 'undelivered') failureReasons.push('沒有送到旅客手上')
  if (reply.replyStatus === 'failed') failureReasons.push('LINE 傳送出錯')

  const marks: Mark[] = []
  if (failureReasons.length > 0) {
    marks.push({ kind: 'failed', label: `${MARK_NAMES.failed}：${failureReasons.join('、')}` })
  }
  if (reply.handedOff) marks.push({ kind: 'handed_off', label: MARK_NAMES.handed_off })
  if (reply.messageDropped) {
    marks.push({ kind: 'message_dropped', label: MARK_NAMES.message_dropped })
  }
  return marks
}

/** 組出整份報表。questions 是期間內全部的問題，由舊到新 */
export function formatQuestionReport(
  questions: readonly RecentQuestion[],
  options: ReportOptions,
): string {
  if (questions.length === 0) return `最近 ${options.days} 天沒有旅客提問。`

  // 編號和標記先用全部問題算好，篩選後編號才不會變
  const travelerNumbers = numberTravelers(questions)
  const markedQuestions = questions.map((question) => ({ question, marks: findMarks(question) }))
  const listedQuestions = markedQuestions
    .filter(({ marks }) => !options.problems || marks.length > 0)
    .slice(-options.limit)

  const questionLines = listedQuestions.map(({ question, marks }) => {
    const traveler = `旅客 ${travelerNumbers.get(question.userId)}`
    const line = `${formatTaipeiTime(question.askedAt)}  ${traveler}  ${toSafeLine(question.text)}`
    if (marks.length === 0) return line
    return `${line}\n             ⚠ ${marks.map((mark) => mark.label).join('｜')}`
  })
  if (questionLines.length === 0) questionLines.push('沒有需要注意的問題。')

  const allMarks = markedQuestions.flatMap(({ marks }) => marks)
  const markCounts = Object.entries(MARK_NAMES).map(
    ([kind, name]) => `${name} ${allMarks.filter((mark) => mark.kind === kind).length}`,
  )

  return [
    ...questionLines,
    '',
    `最近 ${options.days} 天共 ${questions.length} 題（列出 ${listedQuestions.length} 題）｜${markCounts.join('｜')}`,
    '姓名、地址、市話、LINE ID 不會自動遮，請不要把這份內容公開貼出。',
  ].join('\n')
}

// LINE 使用者 ID 換成「第幾位發問的旅客」
export function numberTravelers(questions: readonly RecentQuestion[]): Map<string, number> {
  const uniqueUserIds = [...new Set(questions.map((question) => question.userId))]
  return new Map(uniqueUserIds.map((userId, index) => [userId, index + 1]))
}

const taipeiTime = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

function formatTaipeiTime(time: Date): string {
  // 只取數字自己組：Intl 整串輸出的空白字元會隨 Node 版本不同
  const parts = Object.fromEntries(
    taipeiTime.formatToParts(time).map((part) => [part.type, part.value]),
  )
  return `${parts.month}/${parts.day} ${parts.hour}:${parts.minute}`
}

// 旅客文字會直接印到終端機：控制字元（\p{Cc}）和改變文字方向的字元換成空白，再縮成一行
function toSafeLine(text: string): string {
  const singleLine = text
    .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  // 用 Array.from 逐字切，表情符號不會被切成兩半
  const characters = Array.from(singleLine)
  if (characters.length <= MAX_TEXT_LENGTH) return singleLine
  return `${characters.slice(0, MAX_TEXT_LENGTH).join('')}…（共 ${characters.length} 字）`
}
