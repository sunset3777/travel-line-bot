import {
  todayInTaipei,
  type ChatStore,
  type RecentMessage,
  type RecentSearch,
  type RecentTour,
  type ToolCallLog,
} from '@travel/core'
import { BUSY_TEXT, DAILY_LIMIT_TEXT, maskPii, type Answer } from '@travel/llm'

// 處理佇列裡的一則旅客文字訊息（規格：docs/specs/ai-qa.md「整體流程」「佇列與 Worker」）
// 資料庫、LINE、Claude、現在時間都從 deps 傳進來（依賴注入），測試全用假的，不需要 Redis 和網路

export type AiJob = {
  webhookEventId: string
  userId: string
  // 旅客原文（還沒遮罩）。只在記憶體裡用一次，遮罩後才寫資料庫、送 Claude
  text: string
  replyToken: string
  // Webhook 收到的時間（毫秒）。逾時從這裡開始算，排隊等的時間也算在內
  receivedAt: number
}

export type AssistantRequest = {
  userId: string
  // 已遮罩個資
  userText: string
  // 對話記憶：之前的對話（舊到新，不含這一則）、最近看過的團、最近的搜尋條件（新到舊）
  recentMessages: RecentMessage[]
  recentTours: RecentTour[]
  recentSearches: RecentSearch[]
  now: Date
  signal: AbortSignal
}

export type AssistantResult = Answer & {
  // 實際顯示給旅客的團（id＋名稱），存成「最近看過的團」
  shownTours: { tourId: string; name: string }[]
  toolCalls: ToolCallLog[]
}

// 'expired'：replyToken 失效（LINE 回 Invalid reply token）。其他錯誤直接丟出
export type ReplyOutcome = 'sent' | 'expired'

export type AiJobDependencies = {
  chatStore: Pick<
    ChatStore,
    | 'recordUserMessage'
    | 'reserveDailyReply'
    | 'listRecentTours'
    | 'listRecentMessages'
    | 'listRecentSearches'
    | 'requestHandoff'
    | 'saveShownTours'
    | 'recordBotReply'
  >
  // 全站每日上限（Redis）。today 是台北日期；回傳 false 代表今天全站次數已用完
  reserveGlobalReply: (today: string) => Promise<boolean>
  askAssistant: (request: AssistantRequest) => Promise<AssistantResult>
  line: {
    reply: (replyToken: string, text: string) => Promise<ReplyOutcome>
    push: (userId: string, text: string) => Promise<void>
  }
  now: () => Date
  log: (message: string, details: Record<string, unknown>) => void
  config: {
    model: string
    replyTimeoutMs: number
    dailyLimitPerUser: number
    waitingHumanTimeoutHours: number
    // 只有這些 userId 在 replyToken 失效時可以改用 Push（Push 要錢，Demo 只開給測試帳號）
    pushAllowlist: ReadonlySet<string>
  }
}

export type AiJobResult =
  | { status: 'duplicate' }
  | { status: 'daily_limit' | 'answered' | 'busy'; replyStatus: ReplyStatus }

type ReplyStatus = 'replied' | 'pushed' | 'undelivered' | 'failed'

export async function handleAiJob(job: AiJob, deps: AiJobDependencies): Promise<AiJobResult> {
  const { chatStore, config } = deps
  const startedAt = deps.now()
  const userText = maskPii(job.text)

  // 有沒有試著回覆過旅客。replyToken 只能用一次：回覆過之後就算後面寫紀錄失敗，也不能再送「系統忙碌中」
  let hasTriedToReply = false
  const reply = (text: string) => {
    hasTriedToReply = true
    return deliver(job, text, deps)
  }

  try {
    // 1. 寫入旅客訊息；同一個 LINE 事件已經處理過（重送）就停在這裡，不會重複呼叫 Claude、重複回覆
    const userMessageId = await chatStore.recordUserMessage({
      userId: job.userId,
      webhookEventId: job.webhookEventId,
      textMasked: userText,
    })
    if (userMessageId === null) return { status: 'duplicate' }

    const recordReply = (
      text: string,
      replyStatus: ReplyStatus,
      details: Partial<Parameters<AiJobDependencies['chatStore']['recordBotReply']>[0]> = {},
    ) =>
      chatStore.recordBotReply({
        userId: job.userId,
        inReplyToId: userMessageId,
        textMasked: maskPii(text),
        replyStatus,
        ...details,
      })

    // 2. 次數上限（off_topic 也算一次）
    // 先看個人、再看全站：個人已用完的訊息不佔全站次數
    const today = todayInTaipei(startedAt)
    const isWithinLimit = await chatStore.reserveDailyReply(
      job.userId,
      today,
      config.dailyLimitPerUser,
    )
    let limitFailure: 'daily_limit' | 'global_limit' | null = null
    if (!isWithinLimit) limitFailure = 'daily_limit'
    else if (!(await deps.reserveGlobalReply(today))) limitFailure = 'global_limit'
    if (limitFailure !== null) {
      const replyStatus = await reply(DAILY_LIMIT_TEXT)
      await recordReply(DAILY_LIMIT_TEXT, replyStatus, { failure: limitFailure })
      return { status: 'daily_limit', replyStatus }
    }

    // 3. 問 Claude。截止時間從 Webhook 收到時開始算
    const [recentMessages, recentTours, recentSearches] = await Promise.all([
      chatStore.listRecentMessages(job.userId, userMessageId, startedAt),
      chatStore.listRecentTours(job.userId, startedAt),
      chatStore.listRecentSearches(job.userId, startedAt),
    ])
    const answer = await askWithDeadline(job, deps, {
      userText,
      recentMessages,
      recentTours,
      recentSearches,
      now: startedAt,
    })
    if (answer.ok === false) {
      const replyStatus = await reply(BUSY_TEXT)
      await recordReply(BUSY_TEXT, replyStatus, { model: config.model, failure: answer.failure })
      return { status: 'busy', replyStatus }
    }
    const { result } = answer

    // 4. 轉真人：Answer 只有在「回覆通過檢查、intent 是 handoff、AI 真的呼叫了 request_human」時才有原因
    const handedOff = result.handoffReason !== null
    if (handedOff) {
      await chatStore.requestHandoff(job.userId, startedAt, config.waitingHumanTimeoutHours)
    }

    // 5. 回覆旅客
    const replyStatus = await reply(result.text)
    // 旅客真的收到了，才算「看過」這些團
    const isDelivered = replyStatus === 'replied' || replyStatus === 'pushed'
    if (isDelivered && result.shownTours.length > 0) {
      await chatStore.saveShownTours(job.userId, result.shownTours, startedAt)
    }

    // 6. 記錄 Bot 回覆
    await recordReply(result.text, replyStatus, {
      intent: result.intent,
      model: config.model,
      handedOff,
      failure: result.failure ?? null,
      messageDropped: result.messageDropped,
      toolCalls: result.toolCalls,
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      cacheReadTokens: result.usage.cacheReadTokens,
      latencyMs: deps.now().getTime() - job.receivedAt,
    })
    return { status: 'answered', replyStatus }
  } catch (error) {
    // 資料庫等其他錯誤：還沒回覆過才補一句忙碌（已回覆就只記錄），再把錯誤丟給 Worker
    deps.log('AI 問答處理失敗', { webhookEventId: job.webhookEventId, error })
    if (!hasTriedToReply) await deliver(job, BUSY_TEXT, deps).catch(() => undefined)
    throw error
  }
}

type AskOutcome =
  { ok: true; result: AssistantResult } | { ok: false; failure: 'timeout' | 'model_error' }

async function askWithDeadline(
  job: AiJob,
  deps: AiJobDependencies,
  request: Omit<AssistantRequest, 'userId' | 'signal'>,
): Promise<AskOutcome> {
  const remainingMs = job.receivedAt + deps.config.replyTimeoutMs - deps.now().getTime()
  // 排隊就已經超過時限：不呼叫 Claude，直接回忙碌
  if (remainingMs <= 0) return { ok: false, failure: 'timeout' }

  const controller = new AbortController()
  const asking: Promise<AskOutcome> = deps
    .askAssistant({ ...request, userId: job.userId, signal: controller.signal })
    .then(
      (result) => ({ ok: true as const, result }),
      (error: unknown) => {
        // Claude API 出錯（網路、額度、被取消）都回忙碌；原因記 log
        deps.log('Claude 呼叫失敗', { webhookEventId: job.webhookEventId, error })
        return { ok: false as const, failure: 'model_error' as const }
      },
    )

  // 時間到就直接結束等待（Codex review）：取消訊號只有 Claude 請求會理會，
  // 卡住的若是資料庫查詢，光送取消訊號不會停。晚到的答案會被丟掉，不會送給旅客
  let timer: NodeJS.Timeout | undefined
  const deadline = new Promise<AskOutcome>((resolve) => {
    timer = setTimeout(() => {
      controller.abort()
      resolve({ ok: false, failure: 'timeout' })
    }, remainingMs)
  })

  try {
    return await Promise.race([asking, deadline])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 優先用 Reply（免費）。replyToken 失效且旅客在白名單才改用 Push；不在白名單只記錄。
 * Reply 其他錯誤不改 Push：不確定旅客是不是已經收到，Push 可能讓他收到兩次。
 */
async function deliver(job: AiJob, text: string, deps: AiJobDependencies): Promise<ReplyStatus> {
  try {
    const outcome = await deps.line.reply(job.replyToken, text)
    if (outcome === 'sent') return 'replied'
  } catch (error) {
    deps.log('Reply 失敗', { webhookEventId: job.webhookEventId, error })
    return 'failed'
  }

  if (!deps.config.pushAllowlist.has(job.userId)) return 'undelivered'
  try {
    await deps.line.push(job.userId, text)
    return 'pushed'
  } catch (error) {
    deps.log('Push 失敗', { webhookEventId: job.webhookEventId, error })
    return 'failed'
  }
}
