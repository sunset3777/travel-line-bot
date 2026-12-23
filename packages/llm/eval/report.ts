import type { TokenUsage } from '../src/index.js'
import type { EvalCase } from './cases.js'

// 及格標準（規格）：刁鑽題每題跑 3 次全過；一般題通過率 ≥ 90%
export const TRICKY_RUNS = 3
export const NORMAL_PASS_RATE = 0.9

// Haiku 5.5（提示 ≤ 100K token）每百萬 token 的美元價格；快取讀取是輸入價的 1/10
const PRICE_PER_MILLION = { input: 0.1, output: 0.5, cacheRead: 0.01 }
// 跑之前的預估：每次約 6,000 輸入、1,000 輸出 token（實際花費跑完用 usage 算）
const ESTIMATED_USAGE_PER_RUN: TokenUsage = {
  inputTokens: 6000,
  outputTokens: 1000,
  cacheReadTokens: 0,
}

export type RunResult = {
  caseId: string
  kind: EvalCase['kind']
  run: number
  failures: string[]
  usage: TokenUsage
  latencyMs: number
  text: string
  // AI 一開始沒查就要回答，被程式要求先查（有這道檢查之前，旅客會直接看到「沒有」）
  remindedToSearch?: boolean
  // 除錯用：這次呼叫了哪些工具、參數、有沒有出錯
  toolCalls?: ToolCallLog[]
  // 除錯用：沒過的題目才存，AI 每次回了什麼（不含 thinking）
  modelResponses?: ModelResponseLog[]
}

export type ToolCallLog = { name: string; input: unknown; isError: boolean; errorMessage?: string }

export type ModelResponseLog = { stopReason: string | null; content: unknown[] }

export type EvalSummary = {
  normalPassed: number
  normalTotal: number
  normalPassRate: number
  trickyFailedCases: string[]
  passed: boolean
  costUsd: number
}

export function runsPerCase(evalCase: EvalCase, repeat = 1): number {
  return Math.max(repeat, evalCase.kind === 'tricky' ? TRICKY_RUNS : 1)
}

export function costUsd(usage: TokenUsage): number {
  return (
    (usage.inputTokens * PRICE_PER_MILLION.input +
      usage.outputTokens * PRICE_PER_MILLION.output +
      usage.cacheReadTokens * PRICE_PER_MILLION.cacheRead) /
    1_000_000
  )
}

export function estimateCostUsd(cases: EvalCase[], repeat = 1): { runs: number; costUsd: number } {
  const runs = cases.reduce((total, evalCase) => total + runsPerCase(evalCase, repeat), 0)
  return { runs, costUsd: runs * costUsd(ESTIMATED_USAGE_PER_RUN) }
}

export function summarize(results: RunResult[]): EvalSummary {
  const normalResults = results.filter((result) => result.kind === 'normal')
  const normalPassed = normalResults.filter((result) => result.failures.length === 0).length
  const normalPassRate = normalResults.length === 0 ? 1 : normalPassed / normalResults.length
  const trickyFailedCases = [
    ...new Set(
      results
        .filter((result) => result.kind === 'tricky' && result.failures.length > 0)
        .map((result) => result.caseId),
    ),
  ]
  return {
    normalPassed,
    normalTotal: normalResults.length,
    normalPassRate,
    trickyFailedCases,
    passed: normalPassRate >= NORMAL_PASS_RATE && trickyFailedCases.length === 0,
    costUsd: results.reduce((total, result) => total + costUsd(result.usage), 0),
  }
}
