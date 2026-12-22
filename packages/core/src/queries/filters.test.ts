import { describe, expect, it } from 'vitest'
import { parseTourFilter } from './filters.js'

describe('parseTourFilter', () => {
  it('沒給條件時 limit 預設 10', () => {
    expect(parseTourFilter({})).toEqual({ limit: 10 })
  })

  it('去掉前後空白，空字串視為沒填', () => {
    expect(parseTourFilter({ country: ' 日本 ', region: '' })).toEqual({
      country: '日本',
      limit: 10,
    })
  })

  it('接受完整條件', () => {
    const filter = parseTourFilter({
      area: '歐洲',
      month: '2026-12',
      year: 2026,
      maxPrice: 50000,
      days: 5,
      type: '團體',
      tags: ['溫泉'],
      limit: 20,
    })
    expect(filter).toMatchObject({
      area: '歐洲',
      month: '2026-12',
      year: 2026,
      maxPrice: 50000,
      limit: 20,
    })
  })

  it.each([
    ['月份格式錯誤', { month: '2026-13' }],
    ['月份不是 YYYY-MM', { month: '12月' }],
    ['年份不是 4 位數西元年', { year: 27 }],
    ['年份不是整數', { year: 2027.5 }],
    ['價格為負', { maxPrice: -1 }],
    ['天數為 0', { days: 0 }],
    ['promoOnly 不是布林值', { promoOnly: '是' }],
    ['limit 超過 20', { limit: 21 }],
    ['不認識的欄位', { sql: 'drop table tours' }],
  ])('拒絕不合法的輸入：%s', (_name, input) => {
    expect(() => parseTourFilter(input)).toThrow()
  })
})
