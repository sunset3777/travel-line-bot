import { describe, expect, it } from 'vitest'
import { dateNumbers, formatDate, formatPrice, formatYearMonth } from './format.js'

describe('formatPrice', () => {
  it.each([
    [89900, 'NT$ 89,900'],
    [159900, 'NT$ 159,900'],
    [999, 'NT$ 999'],
    [1000000, 'NT$ 1,000,000'],
  ])('%i → %s', (price, expected) => {
    expect(formatPrice(price)).toBe(expected)
  })
})

describe('formatYearMonth', () => {
  it('月份不補 0', () => {
    expect(formatYearMonth('2027-01-18')).toBe('2027 年 1 月')
  })

  it('12 月', () => {
    expect(formatYearMonth('2026-12-31')).toBe('2026 年 12 月')
  })

  it('格式不對就丟錯', () => {
    expect(() => formatYearMonth('2027/1/18')).toThrow('YYYY-MM-DD')
  })
})

describe('formatDate', () => {
  it('年月日都不補 0', () => {
    expect(formatDate('2027-01-08')).toBe('2027/1/8')
  })
})

describe('dateNumbers', () => {
  it('拆成年、月、日', () => {
    expect(dateNumbers('2027-01-18')).toEqual([2027, 1, 18])
  })
})
