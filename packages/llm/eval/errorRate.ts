import type { RunResult } from './report.js'

// 錯誤率：純函式。AI 每次回答不一定一樣，只看「錯幾次／考幾次」不夠，
// 還要算「真正的錯誤率最高可能是多少」：考 10 次全對，也可能只是運氣好

export type ErrorRate = {
  failedRuns: number
  totalRuns: number
  errorRate: number
  // 95% 把握下的上限。目標「3% 以下」看這個數字
  upperBound: number
  failedCases: { caseId: string; failedRuns: number; totalRuns: number }[]
}

export function measureErrorRate(results: Pick<RunResult, 'caseId' | 'failures'>[]): ErrorRate {
  const countsByCase = new Map<string, { failedRuns: number; totalRuns: number }>()
  for (const { caseId, failures } of results) {
    const counts = countsByCase.get(caseId) ?? { failedRuns: 0, totalRuns: 0 }
    counts.totalRuns += 1
    if (failures.length > 0) counts.failedRuns += 1
    countsByCase.set(caseId, counts)
  }

  const totalRuns = results.length
  const failedRuns = results.filter((result) => result.failures.length > 0).length
  return {
    failedRuns,
    totalRuns,
    errorRate: totalRuns === 0 ? 0 : failedRuns / totalRuns,
    upperBound: errorRateUpperBound(failedRuns, totalRuns),
    failedCases: [...countsByCase]
      .map(([caseId, counts]) => ({ caseId, ...counts }))
      .filter((failedCase) => failedCase.failedRuns > 0)
      .sort((a, b) => b.failedRuns - a.failedRuns),
  }
}

// Clopper–Pearson 單邊上限：找出最大的錯誤率 p，使「錯這麼少次」的機率仍有 5%
export function errorRateUpperBound(failures: number, runs: number, confidence = 0.95): number {
  if (failures >= runs) return 1

  let low = failures / runs
  let high = 1
  for (let step = 0; step < 50; step++) {
    const middle = (low + high) / 2
    if (probabilityOfAtMost(failures, runs, middle) > 1 - confidence) low = middle
    else high = middle
  }
  return low
}

// 二項分布：考 runs 次、每次出錯機率 p，錯 failures 次以下的機率
function probabilityOfAtMost(failures: number, runs: number, p: number): number {
  let term = (1 - p) ** runs
  let total = term
  for (let count = 1; count <= failures; count++) {
    term *= ((runs - count + 1) / count) * (p / (1 - p))
    total += term
  }
  return total
}
