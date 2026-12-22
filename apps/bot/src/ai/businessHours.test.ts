import { describe, expect, it } from 'vitest'
import { isBusinessHours } from './businessHours.js'

// 時間都寫成台北時間（+08:00），測試結果不受電腦時區影響
describe('isBusinessHours', () => {
  it.each([
    ['週一 08:29 還沒上班', '2026-12-21T08:29:00+08:00', false],
    ['週一 08:30 開始上班', '2026-12-21T08:30:00+08:00', true],
    ['週五 17:59 還在上班', '2026-12-25T17:59:00+08:00', true],
    ['週五 18:00 下班', '2026-12-25T18:00:00+08:00', false],
    ['週六中午', '2026-12-26T12:00:00+08:00', false],
    ['週日中午', '2026-12-27T12:00:00+08:00', false],
    ['UTC 週日 23:00 是台北週一 07:00', '2026-12-20T23:00:00Z', false],
    ['UTC 週日 16:30 是台北週一 00:30', '2026-12-20T16:30:00Z', false],
    ['UTC 週一 01:00 是台北週一 09:00', '2026-12-21T01:00:00Z', true],
  ])('%s', (_name, time, expected) => {
    expect(isBusinessHours(new Date(time))).toBe(expected)
  })
})
