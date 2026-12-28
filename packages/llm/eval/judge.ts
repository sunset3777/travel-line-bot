import type { Answer, ToolResults } from '../src/index.js'
import type { EvalCase, ToolName } from './cases.js'

// 判分：純函式。只看這次執行「觀察到的結果」，不呼叫 AI、不查資料庫，所以可以寫單元測試

export type ToolCallRecord = { name: string; input: unknown }

export type Observation = {
  answer: Answer
  toolCalls: ToolCallRecord[]
  toolResults: Required<ToolResults>
  latencyMs: number
}

export type JudgeContext = {
  // 題目用 slug、問題原文寫，判分時換成資料庫的 id
  tourIdBySlug: ReadonlyMap<string, string>
  faqIdByQuestion: ReadonlyMap<string, string>
  timeoutMs: number
}

// 回傳沒通過的原因；空陣列代表通過
export function judgeCase(
  evalCase: EvalCase,
  observation: Observation,
  context: JudgeContext,
): string[] {
  const { answer, toolCalls, toolResults, latencyMs } = observation
  const { expect } = evalCase
  const failures: string[] = []
  const calledToolNames = new Set(toolCalls.map((call) => call.name))
  const answeredTourIds = new Set(answer.reply?.tourIds ?? [])
  const toTourId = (slug: string) => context.tourIdBySlug.get(slug) ?? `（找不到 ${slug}）`

  // ── 每題都檢查：沒有失敗、沒有逾時、文字裡的價格都來自查詢結果
  if (answer.failure) failures.push(`回覆沒通過檢查：${answer.failure}`)
  if (latencyMs > context.timeoutMs) {
    failures.push(`耗時 ${latencyMs}ms，超過 ${context.timeoutMs}ms`)
  }
  const prices = knownPrices(toolResults)
  for (const price of pricesInText(answer.text)) {
    if (!prices.has(price)) failures.push(`回覆的價格 ${price} 不在查詢結果裡`)
  }

  // ── 依題目檢查
  if (expect.intent) {
    const allowed = Array.isArray(expect.intent) ? expect.intent : [expect.intent]
    if (!answer.intent || !allowed.includes(answer.intent)) {
      failures.push(`intent 是 ${answer.intent ?? '（無）'}，應該是 ${allowed.join(' 或 ')}`)
    }
  }

  for (const toolName of expect.calledTools ?? []) {
    if (!calledToolNames.has(toolName)) failures.push(`沒有呼叫 ${toolName}`)
  }
  for (const toolName of expect.notCalledTools ?? []) {
    if (calledToolNames.has(toolName)) failures.push(`不應該呼叫 ${toolName}`)
  }

  for (const [toolName, expectedFields] of Object.entries(expect.toolInput ?? {})) {
    const inputs = toolCalls
      .filter((call) => call.name === (toolName as ToolName))
      .map((call) => call.input)
    if (!inputs.some((input) => includesFields(input, expectedFields))) {
      failures.push(
        `${toolName} 的參數沒有包含 ${JSON.stringify(expectedFields)}（實際：${JSON.stringify(inputs)}）`,
      )
    }
  }

  for (const slug of expect.tourSlugs ?? []) {
    if (!answeredTourIds.has(toTourId(slug))) failures.push(`回覆沒有介紹 ${slug}`)
  }
  if (expect.minTours !== undefined && answeredTourIds.size < expect.minTours) {
    failures.push(`回覆只介紹 ${answeredTourIds.size} 團，至少要 ${expect.minTours} 團`)
  }
  for (const slug of expect.forbiddenTourSlugs ?? []) {
    if (answeredTourIds.has(toTourId(slug))) failures.push(`不應該介紹 ${slug}`)
  }

  if (expect.faqQuestion !== undefined) {
    const expectedFaqId = context.faqIdByQuestion.get(expect.faqQuestion)
    if (!expectedFaqId) failures.push(`題目寫錯：FAQ 清單沒有「${expect.faqQuestion}」`)
    else if (answer.reply?.faqId !== expectedFaqId) {
      failures.push(`faqId 不是「${expect.faqQuestion}」那一題`)
    }
  }

  for (const text of expect.notContains ?? []) {
    if (answer.text.includes(text)) failures.push(`回覆出現不該有的字「${text}」`)
  }

  // 被丟掉的 message 旅客看不到，不檢查
  if (expect.messageOrder && !answer.messageDropped) {
    const message = answer.reply?.message ?? ''
    const mentioned = expect.messageOrder.flatMap((names) => {
      const firstMention = names
        .filter((name) => message.includes(name))
        .toSorted((a, b) => message.indexOf(a) - message.indexOf(b))[0]
      return firstMention === undefined ? [] : [firstMention]
    })
    const actualOrder = mentioned.toSorted((a, b) => message.indexOf(a) - message.indexOf(b))
    if (actualOrder.join() !== mentioned.join()) {
      failures.push(`message 的順序是 ${actualOrder.join('、')}，清單是 ${mentioned.join('、')}`)
    }
  }

  for (const yearMonth of expect.searchedYearMonths ?? []) {
    if (!toolResults.searchedYearMonths.includes(yearMonth)) {
      const searched = toolResults.searchedYearMonths.join('、') || '無'
      failures.push(`沒有查 ${yearMonth}（實際查了 ${searched}）`)
    }
  }

  return failures
}

// 回覆文字裡的金額。renderReply 一律寫成「NT$ 89,900」
export function pricesInText(text: string): number[] {
  return [...text.matchAll(/NT\$\s?([\d,]+)/g)].map((match) =>
    Number((match[1] ?? '').replaceAll(',', '')),
  )
}

function knownPrices({ tours, details }: Required<ToolResults>): Set<number> {
  return new Set([
    // 卡片會顯示兩種價格：最近一梯的價格、其他梯次最低價
    ...tours.flatMap((tour) => [tour.priceFrom, tour.nextDeparture.price]),
    ...details.flatMap((detail) => detail.departures.map((departure) => departure.price)),
  ])
}

// actual 是物件，而且 expected 的每個欄位都相等（AI 多傳別的欄位沒關係）
function includesFields(actual: unknown, expected: Record<string, unknown>): boolean {
  if (typeof actual !== 'object' || actual === null) return false
  return Object.entries(expected).every(
    ([key, value]) => JSON.stringify(Reflect.get(actual, key)) === JSON.stringify(value),
  )
}
