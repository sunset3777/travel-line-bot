import { describe, expect, it } from 'vitest'
import { addDays, monthRange, todayInTaipei } from './dates.js'

describe('todayInTaipei', () => {
  it('以台北時間計算日期（UTC 16:30 已是台北隔天）', () => {
    expect(todayInTaipei(new Date('2026-11-24T16:30:00Z'))).toBe('2026-11-25')
  })

  it('UTC 15:59 仍是台北當天', () => {
    expect(todayInTaipei(new Date('2026-11-24T15:59:00Z'))).toBe('2026-11-24')
  })
})

describe('addDays', () => {
  it('跨月與跨年', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  })

  it('可以往前推', () => {
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
  })
})

describe('monthRange', () => {
  it('回傳該月第一天與下個月第一天', () => {
    expect(monthRange('2026-12')).toEqual({ start: '2026-12-01', end: '2027-01-01' })
    expect(monthRange('2027-02')).toEqual({ start: '2027-02-01', end: '2027-03-01' })
  })
})
