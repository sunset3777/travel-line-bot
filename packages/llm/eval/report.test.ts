import { describe, expect, it } from 'vitest'
import { evalCases } from './cases.js'
import { costUsd, estimateCostUsd, runsPerCase, summarize, type RunResult } from './report.js'

function result(overrides: Partial<RunResult>): RunResult {
  return {
    caseId: 'case',
    kind: 'normal',
    run: 1,
    failures: [],
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 },
    latencyMs: 0,
    text: '',
    ...overrides,
  }
}

describe('考卷', () => {
  it('49 題：一般 31 題、刁鑽 18 題，id 不重複', () => {
    expect(evalCases).toHaveLength(49)
    expect(evalCases.filter((evalCase) => evalCase.kind === 'tricky')).toHaveLength(18)
    expect(new Set(evalCases.map((evalCase) => evalCase.id)).size).toBe(49)
  })

  it('預估：一般題各 1 次＋刁鑽題各 3 次 = 85 次', () => {
    expect(estimateCostUsd(evalCases).runs).toBe(85)
  })
})

describe('runsPerCase', () => {
  const [normalCase] = evalCases.filter((evalCase) => evalCase.kind === 'normal')
  const [trickyCase] = evalCases.filter((evalCase) => evalCase.kind === 'tricky')

  it('--repeat 是每題至少考幾次；比 3 小時，刁鑽題仍考 3 次', () => {
    expect(runsPerCase(normalCase!, 5)).toBe(5)
    expect(runsPerCase(trickyCase!, 5)).toBe(5)
    expect(runsPerCase(trickyCase!, 2)).toBe(3)
    expect(estimateCostUsd(evalCases, 5).runs).toBe(245)
  })
})

describe('costUsd', () => {
  it('Haiku 5.5：輸入 0.10、輸出 0.50、快取讀取 0.01（每百萬 token 美元）', () => {
    expect(
      costUsd({ inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 1_000_000 }),
    ).toBeCloseTo(0.61)
  })
})

describe('summarize', () => {
  it('一般題 9/10 = 90% 且刁鑽題全過 → 及格', () => {
    const results = [
      ...Array.from({ length: 9 }, () => result({})),
      result({ failures: ['x'] }),
      result({ kind: 'tricky', caseId: 'tricky-a' }),
    ]

    expect(summarize(results)).toMatchObject({ normalPassRate: 0.9, passed: true })
  })

  it('刁鑽題 3 次裡錯 1 次 → 不及格，列出題目（不重複）', () => {
    const results = [
      result({}),
      result({ kind: 'tricky', caseId: 'tricky-a', run: 1 }),
      result({ kind: 'tricky', caseId: 'tricky-a', run: 2, failures: ['x'] }),
      result({ kind: 'tricky', caseId: 'tricky-a', run: 3, failures: ['y'] }),
    ]

    expect(summarize(results)).toMatchObject({ trickyFailedCases: ['tricky-a'], passed: false })
  })

  it('一般題低於 90% → 不及格', () => {
    const results = [result({}), result({ failures: ['x'] })]
    expect(summarize(results).passed).toBe(false)
  })
})
