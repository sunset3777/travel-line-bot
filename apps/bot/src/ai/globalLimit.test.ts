import { describe, expect, it, vi } from 'vitest'
import { createGlobalLimit, type GlobalLimitRedis } from './globalLimit.js'

// 假的 Redis：只實作用到的三個指令，存在 Map 裡
function fakeRedis() {
  const store = new Map<string, number | string>()
  const redis = {
    incr: vi.fn(async (key: string) => {
      const next = Number(store.get(key) ?? 0) + 1
      store.set(key, next)
      return next
    }),
    expire: vi.fn(async () => 1),
    set: vi.fn(async (key: string, value: string) => {
      if (store.has(key)) return null
      store.set(key, value)
      return 'OK' as const
    }),
  } satisfies GlobalLimitRedis
  return { redis, store }
}

function setup(limit = 2, allowlist = ['U-dev']) {
  const { redis, store } = fakeRedis()
  const notify = vi.fn(async (_userId: string, _text: string) => {})
  const globalLimit = createGlobalLimit({
    redis,
    limit,
    notify,
    notifyUserIds: new Set(allowlist),
    log: vi.fn(),
  })
  return { globalLimit, redis, store, notify }
}

describe('createGlobalLimit', () => {
  it('還沒到上限：放行，計數 key 含台北日期並設過期', async () => {
    const { globalLimit, redis, store } = setup()

    await expect(globalLimit.reserve('2026-12-22')).resolves.toBe(true)
    expect(store.get('ai:global-count:2026-12-22')).toBe(1)
    expect(redis.expire).toHaveBeenCalledWith('ai:global-count:2026-12-22', 2 * 24 * 60 * 60)
  })

  it('剛好用到上限：還放行；超過才擋', async () => {
    const { globalLimit } = setup(2)

    await expect(globalLimit.reserve('2026-12-22')).resolves.toBe(true)
    await expect(globalLimit.reserve('2026-12-22')).resolves.toBe(true)
    await expect(globalLimit.reserve('2026-12-22')).resolves.toBe(false)
  })

  it('超過上限：Push 通知白名單，同一天只通知一次', async () => {
    const { globalLimit, notify } = setup(1, ['U-dev', 'U-owner'])

    await globalLimit.reserve('2026-12-22')
    await globalLimit.reserve('2026-12-22')
    await globalLimit.reserve('2026-12-22')

    expect(notify).toHaveBeenCalledTimes(2)
    expect(notify.mock.calls.map(([userId]) => userId)).toEqual(['U-dev', 'U-owner'])
    expect(notify.mock.calls[0]?.[1]).toContain('1')
  })

  it('隔天重新計算', async () => {
    const { globalLimit } = setup(1)

    await globalLimit.reserve('2026-12-22')
    await expect(globalLimit.reserve('2026-12-22')).resolves.toBe(false)
    await expect(globalLimit.reserve('2026-12-23')).resolves.toBe(true)
  })

  it('通知失敗：只記 log，照樣回「超過」', async () => {
    const { globalLimit, notify } = setup(0)
    notify.mockRejectedValue(new Error('push failed'))

    await expect(globalLimit.reserve('2026-12-22')).resolves.toBe(false)
  })
})
