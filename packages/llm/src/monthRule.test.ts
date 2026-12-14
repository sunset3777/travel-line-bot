import { describe, expect, it } from 'vitest'
import { resolveMonthCandidates } from './monthRule.js'

describe('resolveMonthCandidates', () => {
  it('問本月：今年本月和明年本月都是候選', () => {
    expect(resolveMonthCandidates(12, '2026-12-10')).toEqual(['2026-12', '2027-12'])
  })

  it('問還沒到的月份：今年和明年都是候選', () => {
    expect(resolveMonthCandidates(5, '2026-03-01')).toEqual(['2026-05', '2027-05'])
  })

  it('問已經整月過去的月份：只剩明年', () => {
    expect(resolveMonthCandidates(3, '2026-12-10')).toEqual(['2027-03'])
  })

  it('12 月問 1 月：跨年，只剩明年 1 月', () => {
    expect(resolveMonthCandidates(1, '2026-12-31')).toEqual(['2027-01'])
  })

  it('1 月 1 日問 12 月：今年 12 月還沒到', () => {
    expect(resolveMonthCandidates(12, '2027-01-01')).toEqual(['2027-12', '2028-12'])
  })

  it('月份不是 1～12 的整數就丟錯（工具 handler 應該先擋掉）', () => {
    expect(() => resolveMonthCandidates(0, '2026-12-10')).toThrow()
    expect(() => resolveMonthCandidates(13, '2026-12-10')).toThrow()
    expect(() => resolveMonthCandidates(1.5, '2026-12-10')).toThrow()
  })
})
