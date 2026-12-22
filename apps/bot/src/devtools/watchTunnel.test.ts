import { describe, expect, it } from 'vitest'
import { watchTunnel } from './watchTunnel.js'

// 依序回傳每次檢查的結果；用完後一律失敗，讓 watchTunnel 會結束
function createCheckResults(results: boolean[]) {
  let checkCount = 0
  return {
    checkWebhook: async () => results[checkCount++] ?? false,
    getCheckCount: () => checkCount,
  }
}

const withoutWaiting = async () => undefined

describe('watchTunnel', () => {
  it('連續失敗 3 次才判定 Tunnel 壞了', async () => {
    const { checkWebhook, getCheckCount } = createCheckResults([true, false, false, false])
    await watchTunnel({ checkWebhook, waitForNextCheck: withoutWaiting })
    expect(getCheckCount()).toBe(4)
  })

  it('中間成功過就重新計算（網路偶爾斷一下不換網址）', async () => {
    const { checkWebhook, getCheckCount } = createCheckResults([false, false, true, false, false])
    await watchTunnel({ checkWebhook, waitForNextCheck: withoutWaiting })
    expect(getCheckCount()).toBe(6)
  })

  it('檢查時丟錯誤（例如斷網）也算失敗', async () => {
    let checkCount = 0
    await watchTunnel({
      checkWebhook: async () => {
        checkCount++
        throw new Error('斷網')
      },
      waitForNextCheck: withoutWaiting,
    })
    expect(checkCount).toBe(3)
  })
})
