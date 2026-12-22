// 全站每日 AI 回覆上限（規格：docs/specs/ai-qa.md「次數上限」）
// 用 Redis 計數，因為之後可能有多個 Worker；INCR 是原子操作，同時加不會算錯

// 只用到這三個 Redis 指令，測試時用 Map 做的假 Redis
export type GlobalLimitRedis = {
  incr: (key: string) => Promise<number>
  expire: (key: string, seconds: number) => Promise<number>
  set: (key: string, value: string, mode: 'EX', seconds: number, flag: 'NX') => Promise<'OK' | null>
}

export type GlobalLimitDependencies = {
  redis: GlobalLimitRedis
  limit: number
  // 超過上限時要通知的人（Push 白名單）
  notifyUserIds: ReadonlySet<string>
  notify: (userId: string, text: string) => Promise<void>
  log: (message: string, details: Record<string, unknown>) => void
}

// 計數保留 2 天：跨過午夜還在處理的工作也算得到，之後自動清掉
const KEY_TTL_SECONDS = 2 * 24 * 60 * 60

export function createGlobalLimit(deps: GlobalLimitDependencies) {
  const { redis, limit } = deps

  /** 先加一再比較：回傳 true 代表這次可以用 AI。today 是台北日期（YYYY-MM-DD） */
  async function reserve(today: string): Promise<boolean> {
    const countKey = `ai:global-count:${today}`
    const count = await redis.incr(countKey)
    if (count === 1) await redis.expire(countKey, KEY_TTL_SECONDS)
    if (count <= limit) return true

    await notifyOncePerDay(today)
    return false
  }

  // SET NX：只有第一個設定成功的人去通知，同一天不會重複 Push（Push 要錢）
  async function notifyOncePerDay(today: string): Promise<void> {
    const isFirst = await redis.set(`ai:global-notified:${today}`, '1', 'EX', KEY_TTL_SECONDS, 'NX')
    if (isFirst !== 'OK') return

    const text = `今天（${today}）AI 問答已達全站上限 ${limit} 次，已暫停到明天。`
    for (const userId of deps.notifyUserIds) {
      await deps.notify(userId, text).catch((error: unknown) => {
        deps.log('全站上限通知失敗', { userId, error })
      })
    }
  }

  return { reserve }
}
