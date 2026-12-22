import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import {
  createPendingWork,
  onShutdownRequest,
  reportReady,
  READY_MESSAGE,
  SHUTDOWN_MESSAGE,
} from './lifecycle.js'

describe('onShutdownRequest', () => {
  it.each([
    ['Ctrl+C', 'SIGINT', undefined],
    ['SIGTERM', 'SIGTERM', undefined],
    ['pnpm live 的收尾通知', 'message', SHUTDOWN_MESSAGE],
    ['pnpm live 自己結束了', 'disconnect', undefined],
  ])('%s 會觸發收尾', (_name, eventName, payload) => {
    const fakeProcess = new EventEmitter()
    const shutdown = vi.fn()
    onShutdownRequest(shutdown, fakeProcess)

    fakeProcess.emit(eventName, payload)

    expect(shutdown).toHaveBeenCalledTimes(1)
  })

  it('收到多次通知只收尾一次', () => {
    const fakeProcess = new EventEmitter()
    const shutdown = vi.fn()
    onShutdownRequest(shutdown, fakeProcess)

    fakeProcess.emit('message', SHUTDOWN_MESSAGE)
    fakeProcess.emit('SIGINT')
    fakeProcess.emit('disconnect')

    expect(shutdown).toHaveBeenCalledTimes(1)
  })

  it('不認得的訊息不處理', () => {
    const fakeProcess = new EventEmitter()
    const shutdown = vi.fn()
    onShutdownRequest(shutdown, fakeProcess)

    fakeProcess.emit('message', { type: 'dependency' })

    expect(shutdown).not.toHaveBeenCalled()
  })
})

describe('reportReady', () => {
  it('由別的程式啟動時，通知對方準備好了', () => {
    const send = vi.fn()
    reportReady({ send })
    expect(send).toHaveBeenCalledWith(READY_MESSAGE)
  })

  it('單獨執行時（沒有 send）不做事', () => {
    expect(() => reportReady({})).not.toThrow()
  })
})

describe('createPendingWork', () => {
  it('等到進行中的工作都做完', async () => {
    const pendingWork = createPendingWork()
    let finishReply: () => void = () => undefined
    let hasFinishedWaiting = false
    pendingWork.track(new Promise<void>((resolve) => (finishReply = resolve)))

    const waiting = pendingWork.waitForAll().then(() => (hasFinishedWaiting = true))
    await Promise.resolve()
    expect(hasFinishedWaiting).toBe(false)

    finishReply()
    await waiting
    expect(hasFinishedWaiting).toBe(true)
  })

  it('其中一個失敗也不會丟錯誤，照樣等完其他的', async () => {
    const pendingWork = createPendingWork()
    pendingWork.track(Promise.reject(new Error('回覆失敗')))
    pendingWork.track(Promise.resolve())
    await expect(pendingWork.waitForAll()).resolves.toBeUndefined()
  })

  it('沒有進行中的工作：馬上結束', async () => {
    await expect(createPendingWork().waitForAll()).resolves.toBeUndefined()
  })
})
