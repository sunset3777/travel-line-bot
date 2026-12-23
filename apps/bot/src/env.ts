import { z } from 'zod'

const requiredString = (name: string) => {
  const message = `請在 .env 設定 ${name}`
  return z.string({ error: message }).min(1, message)
}

const positiveInt = (name: string, defaultValue: number) =>
  z.coerce
    .number()
    .int({ error: `${name} 要是正整數` })
    .positive({ error: `${name} 要是正整數` })
    .default(defaultValue)

// Webhook 伺服器需要的：LINE 金鑰、埠號、Redis（排入佇列）
const serverEnvSchema = z.object({
  LINE_CHANNEL_SECRET: requiredString('LINE_CHANNEL_SECRET'),
  LINE_CHANNEL_ACCESS_TOKEN: requiredString('LINE_CHANNEL_ACCESS_TOKEN'),
  PORT: z.coerce.number().int().positive().default(3000),
  REDIS_URL: z.string().min(1).default('redis://localhost:6379'),
})

// pnpm tunnel 另外需要的：有填 ngrok 金鑰就用 ngrok（固定網址），沒填用 Cloudflare 快速 Tunnel
const tunnelEnvSchema = serverEnvSchema.extend({
  NGROK_AUTHTOKEN: z
    .string()
    .trim()
    .optional()
    .transform((authtoken) => authtoken || undefined),
})

// Worker 另外需要資料庫、Claude 和 AI 設定（預設值見 docs/specs/ai-qa.md「設定值」）
const workerEnvSchema = serverEnvSchema.extend({
  DATABASE_URL: requiredString('DATABASE_URL'),
  ANTHROPIC_API_KEY: requiredString('ANTHROPIC_API_KEY'),
  AI_MODEL: z.string().min(1).default('claude-haiku-5-5'),
  AI_REPLY_TIMEOUT_MS: positiveInt('AI_REPLY_TIMEOUT_MS', 20000),
  AI_MAX_TOOL_ROUNDS: positiveInt('AI_MAX_TOOL_ROUNDS', 3),
  AI_DAILY_LIMIT_PER_USER: positiveInt('AI_DAILY_LIMIT_PER_USER', 30),
  AI_DAILY_LIMIT_GLOBAL: positiveInt('AI_DAILY_LIMIT_GLOBAL', 1000),
  HUMAN_MODE_TIMEOUT_HOURS: positiveInt('HUMAN_MODE_TIMEOUT_HOURS', 24),
  // 逗號分隔的 LINE userId → Set（空白、空項目去掉）
  PUSH_ALLOWLIST_USER_IDS: z
    .string()
    .default('')
    .transform(
      (value) =>
        new Set(
          value
            .split(',')
            .map((userId) => userId.trim())
            .filter(Boolean),
        ),
    ),
})

export type Env = z.infer<typeof serverEnvSchema>
export type TunnelEnv = z.infer<typeof tunnelEnvSchema>
export type WorkerEnv = z.infer<typeof workerEnvSchema>

// 啟動時檢查環境變數：缺少就直接報錯，不要等到執行一半才壞掉
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  return parseEnv(serverEnvSchema, source)
}

export function loadTunnelEnv(source: NodeJS.ProcessEnv = process.env): TunnelEnv {
  return parseEnv(tunnelEnvSchema, source)
}

export function loadWorkerEnv(source: NodeJS.ProcessEnv = process.env): WorkerEnv {
  return parseEnv(workerEnvSchema, source)
}

function parseEnv<Schema extends z.ZodType>(
  schema: Schema,
  source: NodeJS.ProcessEnv,
): z.output<Schema> {
  const result = schema.safeParse(source)
  if (!result.success) {
    const messages = result.error.issues
      .map((issue) => `- ${issue.path.join('.')}：${issue.message}`)
      .join('\n')
    throw new Error(`環境變數設定有誤：\n${messages}`)
  }
  return result.data
}
