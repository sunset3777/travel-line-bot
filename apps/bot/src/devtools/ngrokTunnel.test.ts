import { describe, expect, it, vi } from 'vitest'
import { openNgrokTunnel, type NgrokForward } from './ngrokTunnel.js'

const AUTHTOKEN = 'secret-authtoken'

function createForward(url: string | null = 'https://fixed.ngrok-free.app') {
  const close = vi.fn(async () => undefined)
  const forward = vi.fn<NgrokForward>(async () => ({ url: () => url, close }))
  return { forward, close }
}

describe('openNgrokTunnel', () => {
  it('把本機埠號接到 ngrok，回傳對外網址', async () => {
    const { forward } = createForward()
    const tunnel = await openNgrokTunnel({
      authtoken: AUTHTOKEN,
      port: 3000,
      log: vi.fn(),
      forward,
    })
    expect(tunnel.url).toBe('https://fixed.ngrok-free.app')
    expect(forward).toHaveBeenCalledWith(
      expect.objectContaining({ addr: 3000, authtoken: AUTHTOKEN }),
    )
  })

  it('close 會關掉 ngrok 連線', async () => {
    const { forward, close } = createForward()
    const tunnel = await openNgrokTunnel({
      authtoken: AUTHTOKEN,
      port: 3000,
      log: vi.fn(),
      forward,
    })
    await tunnel.close()
    expect(close).toHaveBeenCalledOnce()
  })

  it('開著的時候要讓程式持續執行，關掉後才放手（ngrok 的連線不會讓 Node 保持執行）', async () => {
    vi.useFakeTimers()
    try {
      const { forward } = createForward()
      const tunnel = await openNgrokTunnel({
        authtoken: AUTHTOKEN,
        port: 3000,
        log: vi.fn(),
        forward,
      })
      expect(vi.getTimerCount()).toBe(1)
      await tunnel.close()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('斷線和重新連上時留下紀錄', async () => {
    const { forward } = createForward()
    const log = vi.fn()
    await openNgrokTunnel({ authtoken: AUTHTOKEN, port: 3000, log, forward })
    const { onStatusChange } = forward.mock.calls[0]![0]
    onStatusChange('closed')
    onStatusChange('connected')
    expect(log.mock.calls.flat()).toEqual([
      expect.stringContaining('斷線'),
      expect.stringContaining('已連上'),
    ])
  })

  it('ngrok 的錯誤訊息會附上 authtoken，丟出前要遮掉', async () => {
    const forward: NgrokForward = async () => {
      throw new Error(`authentication failed. Your authtoken: ${AUTHTOKEN} ERR_NGROK_105`)
    }
    const opening = openNgrokTunnel({ authtoken: AUTHTOKEN, port: 3000, log: vi.fn(), forward })
    const error = await opening.catch((reason: unknown) => reason)
    expect(String(error)).toContain('ERR_NGROK_105')
    expect(String(error)).toContain('NGROK_AUTHTOKEN')
    expect(String(error)).not.toContain(AUTHTOKEN)
  })

  it('沒有拿到網址時丟錯誤', async () => {
    const { forward } = createForward(null)
    await expect(
      openNgrokTunnel({ authtoken: AUTHTOKEN, port: 3000, log: vi.fn(), forward }),
    ).rejects.toThrow('沒有回傳網址')
  })
})
