import { describe, expect, it } from 'vitest'
import { describeError } from './describeError.js'

const OFFLINE_HINT = '連不上資料庫。請先開啟 Docker Desktop，再執行 pnpm db:up'

function connectionRefused(): Error {
  return Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' })
}

describe('describeError', () => {
  it('沒有 cause：直接用錯誤本身的訊息', () => {
    expect(describeError(new Error('參數不正確'))).toBe('參數不正確')
  })

  it('連線被拒絕：提示先開資料庫', () => {
    expect(describeError(connectionRefused())).toBe(OFFLINE_HINT)
  })

  it('連線錯誤被包了多層 cause，還是認得出來', () => {
    const queryError = new Error('Failed query: select ...', { cause: connectionRefused() })
    expect(describeError(new Error('外層', { cause: queryError }))).toBe(OFFLINE_HINT)
  })

  it('其他資料庫錯誤：印最底層的原因，不印外層的 SQL', () => {
    const tableMissing = new Error('relation "chat_logs" does not exist')
    const queryError = new Error('Failed query: select ...', { cause: tableMissing })
    expect(describeError(queryError)).toBe('relation "chat_logs" does not exist')
  })

  it.each([
    ['文字錯誤', '文字錯誤'],
    [undefined, 'undefined'],
    [null, 'null'],
  ])('丟出的不是 Error（%s）：轉成文字，不會再出錯', (thrownValue, expectedText) => {
    expect(describeError(thrownValue)).toBe(expectedText)
  })
})
