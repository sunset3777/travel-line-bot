import Anthropic from '@anthropic-ai/sdk'
import { messagingApi } from '@line/bot-sdk'
import { createCatalog, createChatStore, createDatabase } from '@travel/core'
import { Worker } from 'bullmq'
import { Redis } from 'ioredis'
import { createAskAssistant } from './ai/askAssistant.js'
import { createGlobalLimit } from './ai/globalLimit.js'
import { handleAiJob, type AiJob, type AiJobDependencies } from './ai/handleAiJob.js'
import { createLineMessaging } from './ai/lineMessaging.js'
import { loadWorkerEnv } from './env.js'
import { onShutdownRequest, reportReady } from './lifecycle.js'
import { AI_CHAT_QUEUE } from './queue.js'

// Worker 程序：從 BullMQ 取出旅客的文字訊息，交給 handleAiJob。
// 這個檔案只負責「把真的東西接起來」，流程本身都在 handleAiJob（有單元測試）

const env = loadWorkerEnv()
const log: AiJobDependencies['log'] = (message, details) => console.error(message, details)

const { db, close: closeDatabase } = createDatabase(env.DATABASE_URL)
const chatStore = createChatStore(db)
const catalog = createCatalog(db)
const claude = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY })
const line = createLineMessaging(
  new messagingApi.MessagingApiClient({ channelAccessToken: env.LINE_CHANNEL_ACCESS_TOKEN }),
)
// BullMQ 的 Worker 會一直等新工作，規定 maxRetriesPerRequest 要是 null
const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null })

const globalLimit = createGlobalLimit({
  redis,
  limit: env.AI_DAILY_LIMIT_GLOBAL,
  notifyUserIds: env.PUSH_ALLOWLIST_USER_IDS,
  notify: line.push,
  log,
})

const deps: AiJobDependencies = {
  chatStore,
  reserveGlobalReply: globalLimit.reserve,
  askAssistant: createAskAssistant({
    createMessage: (params, options) => claude.messages.create(params, options),
    catalog,
    recordSearch: chatStore.recordSearch,
    model: env.AI_MODEL,
    maxToolRounds: env.AI_MAX_TOOL_ROUNDS,
  }),
  line,
  now: () => new Date(),
  log,
  config: {
    model: env.AI_MODEL,
    replyTimeoutMs: env.AI_REPLY_TIMEOUT_MS,
    dailyLimitPerUser: env.AI_DAILY_LIMIT_PER_USER,
    waitingHumanTimeoutHours: env.HUMAN_MODE_TIMEOUT_HOURS,
    pushAllowlist: env.PUSH_ALLOWLIST_USER_IDS,
  },
}

// concurrency 1：全部排一條隊（Demo 已知限制，使用者鎖在 M4）
const worker = new Worker<AiJob>(AI_CHAT_QUEUE, (job) => handleAiJob(job.data, deps), {
  connection: redis,
  concurrency: 1,
})

worker.on('completed', (job, result) => {
  console.log('AI 問答完成', { webhookEventId: job.id, result })
})
worker.on('failed', (job, error) => {
  log('AI 問答失敗', { webhookEventId: job?.id, error })
})

await worker.waitUntilReady()
console.log(`AI Worker 啟動：佇列 ${AI_CHAT_QUEUE}，模型 ${env.AI_MODEL}`)

// 關閉時先等手上的工作做完，再關資料庫和 Redis
async function shutdown(): Promise<void> {
  await worker.close()
  await redis.quit()
  await closeDatabase()
  process.exit(0)
}
onShutdownRequest(() => void shutdown())
reportReady()
