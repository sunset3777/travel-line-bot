import { describe, expect, it } from 'vitest'
import { errorRateUpperBound, measureErrorRate } from './errorRate.js'

describe('errorRateUpperBound：95% 把握下，真正的錯誤率最高可能是多少', () => {
  it.each([
    // 對照：100 次全對約 3%（常用的「3 / 次數」估法）
    [0, 100, 0.0295],
    [0, 230, 0.0129],
    [2, 230, 0.0271],
    [2, 76, 0.0805],
  ])('錯 %i 次／共 %i 次 → 約 %f', (failures, runs, expected) => {
    expect(errorRateUpperBound(failures, runs)).toBeCloseTo(expected, 3)
  })

  it('沒考過或全錯 → 100%', () => {
    expect(errorRateUpperBound(0, 0)).toBe(1)
    expect(errorRateUpperBound(5, 5)).toBe(1)
  })
})

describe('measureErrorRate', () => {
  it('列出整體錯誤率、上限，以及每一題錯幾次（錯最多的在前）', () => {
    const results = [
      { caseId: 'a', failures: [] },
      { caseId: 'a', failures: ['x'] },
      { caseId: 'b', failures: ['x'] },
      { caseId: 'b', failures: ['y'] },
      { caseId: 'c', failures: [] },
    ]

    expect(measureErrorRate(results)).toMatchObject({
      failedRuns: 3,
      totalRuns: 5,
      errorRate: 0.6,
      failedCases: [
        { caseId: 'b', failedRuns: 2, totalRuns: 2 },
        { caseId: 'a', failedRuns: 1, totalRuns: 2 },
      ],
    })
  })
})
