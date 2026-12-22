import { messagingApi, middleware, SignatureValidationFailed, type webhook } from '@line/bot-sdk'
import { Queue } from 'bullmq'
import express, { type NextFunction, type Request, type Response } from 'express'
import { Redis } from 'ioredis'
import { createLineMessaging } from './ai/lineMessaging.js'
import { loadEnv } from './env.js'
import { buildReply, getReplyToken } from './handlers/buildReply.js'
import { toAiJob } from './handlers/toAiJob.js'
import { createPendingWork, onShutdownRequest, reportReady } from './lifecycle.js'
import { AI_CHAT_QUEUE, enqueueAiJob } from './queue.js'

const env = loadEnv()

const client = new messagingApi.MessagingApiClient({
  channelAccessToken: env.LINE_CHANNEL_ACCESS_TOKEN,
})

const line = createLineMessaging(client)
const redis = new Redis(env.REDIS_URL)
const aiChatQueue = new Queue(AI_CHAT_QUEUE, { connection: redis })

// 回 200 之後才送的回覆（加好友等）。LINE 已經收到 200，不會重送，所以關閉前要等它們送完
const pendingReplies = createPendingWork()

const app = express()

// 健康檢查：部署後 CD 會打這個網址確認服務正常
app.get('/health', (_req, res) => {
  res.json({ ok: true })
})

// LINE Webhook
// middleware 會用 Channel Secret 驗證簽章，驗證失敗直接拒絕。
// 注意：這條路由前面不能加 express.json()，簽章驗證需要原始 body。
app.post(
  '/webhook',
  middleware({ channelSecret: env.LINE_CHANNEL_SECRET }),
  async (req, res, next) => {
    const { events } = req.body as webhook.CallbackRequest
    const receivedAt = Date.now()

    try {
      // 文字訊息先排進佇列，排好才回 200。Redis 掛掉時回 500，LINE 會依設定重送，訊息不會默默不見
      // （AI 要好幾秒，不能在這裡等：LINE 要求 Webhook 盡快回應）
      for (const event of events) {
        const job = toAiJob(event, receivedAt)
        if (!job) continue
        // 「輸入中」動畫：不等它完成，失敗只記 log（旅客排隊時也看得到反應）
        line.showLoading(job.userId).catch((error: unknown) => {
          console.error('輸入中動畫失敗', { webhookEventId: job.webhookEventId, error })
        })
        await enqueueAiJob(aiChatQueue, job)
      }
    } catch (error) {
      next(error)
      return
    }
    res.sendStatus(200)

    // 其他事件（加好友等）照舊直接回覆
    for (const event of events) {
      if (!toAiJob(event, receivedAt)) pendingReplies.track(handleEvent(event))
    }
  },
)

async function handleEvent(event: webhook.Event): Promise<void> {
  const replyToken = getReplyToken(event)
  const messages = buildReply(event)
  if (!replyToken || !messages) return

  try {
    await client.replyMessage({ replyToken, messages })
  } catch (error) {
    console.error('回覆失敗', { webhookEventId: event.webhookEventId, error })
  }
}

// 簽章錯誤回 401（不是 LINE 送來的請求），其他錯誤回 500
app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof SignatureValidationFailed) {
    res.status(401).send('Invalid signature')
    return
  }
  console.error(error)
  res.status(500).send('Internal Server Error')
})

const server = app.listen(env.PORT, (error) => {
  // 例如埠號被佔用：直接結束，不要印出「啟動」卻收不到訊息
  if (error) throw error
  console.log(`Bot 啟動：http://localhost:${env.PORT}（Webhook 路徑：/webhook）`)
  reportReady()
})

// 關閉時不再收新請求，等進行中的請求排進佇列、已開始的回覆送完，再關 Redis
function shutdown(): void {
  server.close(() => {
    void pendingReplies
      .waitForAll()
      .then(() => aiChatQueue.close())
      .then(() => redis.quit())
      .finally(() => process.exit(0))
  })
}
onShutdownRequest(shutdown)
