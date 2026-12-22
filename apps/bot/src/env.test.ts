import { describe, expect, it } from 'vitest'
import { loadEnv, loadTunnelEnv, loadWorkerEnv } from './env.js'

const lineKeys = { LINE_CHANNEL_SECRET: 's', LINE_CHANNEL_ACCESS_TOKEN: 't' }

describe('loadEnv（Webhook 伺服器）', () => {
  it('缺少 LINE 金鑰時列出要設定的變數', () => {
    expect(() => loadEnv({})).toThrow(/LINE_CHANNEL_SECRET[\s\S]*LINE_CHANNEL_ACCESS_TOKEN/)
  })

  it('PORT 未設定時預設 3000，REDIS_URL 預設本機', () => {
    const env = loadEnv(lineKeys)
    expect(env.PORT).toBe(3000)
    expect(env.REDIS_URL).toBe('redis://localhost:6379')
  })
})

describe('loadTunnelEnv（pnpm tunnel）', () => {
  it('沒填 NGROK_AUTHTOKEN（或留空）代表不用 ngrok', () => {
    expect(loadTunnelEnv(lineKeys).NGROK_AUTHTOKEN).toBeUndefined()
    expect(loadTunnelEnv({ ...lineKeys, NGROK_AUTHTOKEN: ' ' }).NGROK_AUTHTOKEN).toBeUndefined()
  })

  it('去掉複製時多帶的空白', () => {
    expect(loadTunnelEnv({ ...lineKeys, NGROK_AUTHTOKEN: ' abc ' }).NGROK_AUTHTOKEN).toBe('abc')
  })
})

describe('loadWorkerEnv（Worker）', () => {
  const required = {
    ...lineKeys,
    DATABASE_URL: 'postgres://localhost/travel',
    ANTHROPIC_API_KEY: 'key',
  }

  it('缺少資料庫和 Claude 金鑰時列出要設定的變數', () => {
    expect(() => loadWorkerEnv(lineKeys)).toThrow(/DATABASE_URL[\s\S]*ANTHROPIC_API_KEY/)
  })

  it('AI 設定沒填時用規格的預設值', () => {
    const env = loadWorkerEnv(required)
    expect(env).toMatchObject({
      AI_MODEL: 'claude-haiku-5-5',
      AI_REPLY_TIMEOUT_MS: 20000,
      AI_MAX_TOOL_ROUNDS: 3,
      AI_DAILY_LIMIT_PER_USER: 30,
      AI_DAILY_LIMIT_GLOBAL: 1000,
      HUMAN_MODE_TIMEOUT_HOURS: 24,
    })
    expect(env.PUSH_ALLOWLIST_USER_IDS).toEqual(new Set())
  })

  it('Push 白名單：逗號分隔，去掉空白和空項目', () => {
    const env = loadWorkerEnv({ ...required, PUSH_ALLOWLIST_USER_IDS: ' U1 , U2,,' })
    expect(env.PUSH_ALLOWLIST_USER_IDS).toEqual(new Set(['U1', 'U2']))
  })

  it('數字設定填錯（不是正整數）會報錯', () => {
    expect(() => loadWorkerEnv({ ...required, AI_DAILY_LIMIT_GLOBAL: '0' })).toThrow(
      /AI_DAILY_LIMIT_GLOBAL/,
    )
  })
})
