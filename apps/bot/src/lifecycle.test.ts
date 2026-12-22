import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { onShutdownRequest, reportReady, READY_MESSAGE, SHUTDOWN_MESSAGE } from './lifecycle.js'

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
