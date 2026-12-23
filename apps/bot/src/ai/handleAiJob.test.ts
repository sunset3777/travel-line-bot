import { DAILY_LIMIT_TEXT } from '@travel/llm'
import { describe, expect, it, vi } from 'vitest'
import {
  handleAiJob,
  type AiJob,
  type AiJobDependencies,
  type AssistantResult,
} from './handleAiJob.js'

// 全部用假的 deps：不需要資料庫、Redis、LINE、Claude
const RECEIVED_AT = new Date('2026-12-22T04:00:00.000Z')
const USER_MESSAGE_ID = 'message-1'

const job: AiJob = {
  webhookEventId: 'event-1',
  userId: 'U-guest',
  text: '我的手機 0912345678，1 月有歐洲團嗎？',
  replyToken: 'reply-token',
  receivedAt: RECEIVED_AT.getTime(),
}

function assistantResult(overrides: Partial<AssistantResult> = {}): AssistantResult {
  return {
    text: '幫您找到 1 團',
    intent: 'search_tours',
    reply: { intent: 'search_tours', message: '幫您找到 1 團', tourIds: ['tour-1'] },
    messageDropped: false,
    remindedToSearch: false,
    handoffReason: null,
    usage: { inputTokens: 6000, outputTokens: 800, cacheReadTokens: 4000 },
    shownTours: [{ tourId: 'tour-1', name: '歐洲 10 天' }],
    toolCalls: [{ name: 'search_tours', input: { area: '歐洲', month: 1 } }],
    ...overrides,
  }
}

type Store = AiJobDependencies['chatStore']
type Line = AiJobDependencies['line']

function createDeps(overrides: { pushAllowlist?: string[]; elapsedMs?: number } = {}) {
  const chatStore = {
    recordUserMessage: vi.fn<Store['recordUserMessage']>(async () => USER_MESSAGE_ID),
    reserveDailyReply: vi.fn<Store['reserveDailyReply']>(async () => true),
    listRecentTours: vi.fn<Store['listRecentTours']>(async () => []),
    listRecentMessages: vi.fn<Store['listRecentMessages']>(async () => []),
    listRecentSearches: vi.fn<Store['listRecentSearches']>(async () => []),
    requestHandoff: vi.fn<Store['requestHandoff']>(async () => true),
    saveShownTours: vi.fn<Store['saveShownTours']>(async () => {}),
    recordBotReply: vi.fn<Store['recordBotReply']>(async () => {}),
  }
  const deps = {
    chatStore,
    reserveGlobalReply: vi.fn<AiJobDependencies['reserveGlobalReply']>(async () => true),
    askAssistant: vi.fn<AiJobDependencies['askAssistant']>(async () => assistantResult()),
    line: {
      reply: vi.fn<Line['reply']>(async () => 'sent'),
      push: vi.fn<Line['push']>(async () => {}),
    },
    // 每次問時間都往前走 elapsedMs，算延遲用
    now: () => new Date(RECEIVED_AT.getTime() + (overrides.elapsedMs ?? 0)),
    log: vi.fn(),
    config: {
      model: 'claude-haiku-5-5',
      replyTimeoutMs: 20000,
      dailyLimitPerUser: 30,
      waitingHumanTimeoutHours: 24,
      pushAllowlist: new Set(overrides.pushAllowlist ?? []),
    },
  } satisfies AiJobDependencies
  return deps
}

function recordedBotReply(deps: ReturnType<typeof createDeps>) {
  return deps.chatStore.recordBotReply.mock.calls[0]?.[0]
}

describe('handleAiJob：正常回答', () => {
  it('遮罩個資後才寫資料庫、送 Claude', async () => {
    const deps = createDeps()
    await handleAiJob(job, deps)

    const masked = '我的手機 [手機]，1 月有歐洲團嗎？'
    expect(deps.chatStore.recordUserMessage).toHaveBeenCalledWith({
      userId: 'U-guest',
      webhookEventId: 'event-1',
      textMasked: masked,
    })
    expect(deps.askAssistant).toHaveBeenCalledWith(
      expect.objectContaining({ userText: masked, userId: 'U-guest' }),
    )
  })

  it('讀出這位旅客的對話記憶交給 AI，之前的對話不含現在這一則', async () => {
    const deps = createDeps()
    const recentMessages = [{ role: 'user' as const, text: '有日本團嗎？', intent: null }]
    const recentSearches = [{ filter: { place: '日本' }, searchedAt: RECEIVED_AT }]
    deps.chatStore.listRecentMessages.mockResolvedValue(recentMessages)
    deps.chatStore.listRecentSearches.mockResolvedValue(recentSearches)
    await handleAiJob(job, deps)

    expect(deps.chatStore.listRecentMessages).toHaveBeenCalledWith(
      'U-guest',
      USER_MESSAGE_ID,
      expect.any(Date),
    )
    expect(deps.askAssistant).toHaveBeenCalledWith(
      expect.objectContaining({ recentMessages, recentSearches }),
    )
  })

  it('用 Reply 回覆，存最近看過的團，記錄回覆內容、工具呼叫與花費', async () => {
    const deps = createDeps({ elapsedMs: 3200 })
    const result = await handleAiJob(job, deps)

    expect(result).toEqual({ status: 'answered', replyStatus: 'replied' })
    expect(deps.line.reply).toHaveBeenCalledWith('reply-token', '幫您找到 1 團')
    expect(deps.chatStore.saveShownTours).toHaveBeenCalledWith(
      'U-guest',
      [{ tourId: 'tour-1', name: '歐洲 10 天' }],
      expect.any(Date),
    )
    expect(recordedBotReply(deps)).toMatchObject({
      inReplyToId: USER_MESSAGE_ID,
      replyStatus: 'replied',
      intent: 'search_tours',
      model: 'claude-haiku-5-5',
      handedOff: false,
      failure: null,
      toolCalls: [{ name: 'search_tours', input: { area: '歐洲', month: 1 } }],
      inputTokens: 6000,
      latencyMs: 3200,
    })
  })

  it('AI 回覆沒過檢查（回「建議由專人確認」）：照樣回覆，並記下失敗原因', async () => {
    const deps = createDeps()
    deps.askAssistant.mockResolvedValue(
      assistantResult({
        text: '這個問題建議由專人確認',
        intent: null,
        reply: null,
        failure: 'unknown_tour_id',
        shownTours: [],
      }),
    )
    await handleAiJob(job, deps)

    expect(deps.chatStore.saveShownTours).not.toHaveBeenCalled()
    expect(recordedBotReply(deps)).toMatchObject({ intent: null, failure: 'unknown_tour_id' })
  })
})

describe('handleAiJob：去重與次數上限', () => {
  it('同一個事件已經處理過：什麼都不做', async () => {
    const deps = createDeps()
    deps.chatStore.recordUserMessage.mockResolvedValue(null)

    expect(await handleAiJob(job, deps)).toEqual({ status: 'duplicate' })
    expect(deps.askAssistant).not.toHaveBeenCalled()
    expect(deps.line.reply).not.toHaveBeenCalled()
  })

  it('今天次數用完：回固定文字，不呼叫 Claude', async () => {
    const deps = createDeps()
    deps.chatStore.reserveDailyReply.mockResolvedValue(false)

    expect(await handleAiJob(job, deps)).toEqual({ status: 'daily_limit', replyStatus: 'replied' })
    expect(deps.askAssistant).not.toHaveBeenCalled()
    expect(deps.line.reply.mock.calls[0]?.[1]).toContain('已達上限')
    expect(recordedBotReply(deps)).toMatchObject({ failure: 'daily_limit' })
  })

  it('全站今天的次數用完：回固定文字，不呼叫 Claude，記 global_limit', async () => {
    const deps = createDeps()
    deps.reserveGlobalReply.mockResolvedValue(false)
    const result = await handleAiJob(job, deps)

    expect(result).toEqual({ status: 'daily_limit', replyStatus: 'replied' })
    expect(deps.reserveGlobalReply).toHaveBeenCalledWith('2026-12-22')
    expect(deps.askAssistant).not.toHaveBeenCalled()
    expect(deps.line.reply).toHaveBeenCalledWith('reply-token', DAILY_LIMIT_TEXT)
    expect(recordedBotReply(deps)).toMatchObject({ failure: 'global_limit' })
  })

  it('個人次數已用完：不再算進全站次數', async () => {
    const deps = createDeps()
    deps.chatStore.reserveDailyReply.mockResolvedValue(false)
    await handleAiJob(job, deps)

    expect(deps.reserveGlobalReply).not.toHaveBeenCalled()
  })

  it('用台北日期算次數（UTC 還是前一天時）', async () => {
    const deps = createDeps()
    const lateNightJob = { ...job, receivedAt: Date.parse('2026-12-22T16:30:00Z') }
    deps.now = () => new Date('2026-12-22T16:30:00Z')
    await handleAiJob(lateNightJob, deps)

    expect(deps.chatStore.reserveDailyReply).toHaveBeenCalledWith('U-guest', '2026-12-23', 30)
  })
})

describe('handleAiJob：轉真人', () => {
  it('有轉真人原因：改成等待真人，記錄 handedOff', async () => {
    const deps = createDeps()
    deps.askAssistant.mockResolvedValue(
      assistantResult({ intent: 'handoff', handoffReason: '要退費', shownTours: [] }),
    )
    await handleAiJob(job, deps)

    expect(deps.chatStore.requestHandoff).toHaveBeenCalledWith('U-guest', expect.any(Date), 24)
    expect(recordedBotReply(deps)).toMatchObject({ handedOff: true })
  })

  it('沒有轉真人原因：不改狀態', async () => {
    const deps = createDeps()
    await handleAiJob(job, deps)
    expect(deps.chatStore.requestHandoff).not.toHaveBeenCalled()
  })
})

describe('handleAiJob：逾時與錯誤', () => {
  it('排隊就超過時限：不呼叫 Claude，回忙碌', async () => {
    const deps = createDeps({ elapsedMs: 20000 })

    expect(await handleAiJob(job, deps)).toEqual({ status: 'busy', replyStatus: 'replied' })
    expect(deps.askAssistant).not.toHaveBeenCalled()
    expect(deps.line.reply.mock.calls[0]?.[1]).toContain('忙碌')
    expect(recordedBotReply(deps)).toMatchObject({ failure: 'timeout' })
  })

  it('Claude 太慢：到截止時間取消呼叫，回忙碌', async () => {
    vi.useFakeTimers()
    try {
      const deps = createDeps({ elapsedMs: 5000 })
      deps.askAssistant.mockImplementation(
        ({ signal }) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(new Error('aborted')))
          }),
      )
      const handling = handleAiJob(job, deps)
      // 收到後已過 5 秒，剩 15 秒
      await vi.advanceTimersByTimeAsync(15000)

      expect(await handling).toEqual({ status: 'busy', replyStatus: 'replied' })
      expect(recordedBotReply(deps)).toMatchObject({ failure: 'timeout' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('卡住的不是 Claude（不理會取消訊號）：時間到也回忙碌，晚到的答案不送', async () => {
    vi.useFakeTimers()
    try {
      const deps = createDeps({ elapsedMs: 5000 })
      // 例如資料庫查詢卡住：收到取消訊號也不會停，25 秒後才回來
      deps.askAssistant.mockImplementation(
        () => new Promise((resolve) => setTimeout(() => resolve(assistantResult()), 25000)),
      )
      const handling = handleAiJob(job, deps)
      await vi.advanceTimersByTimeAsync(15000)

      expect(await handling).toEqual({ status: 'busy', replyStatus: 'replied' })
      expect(deps.line.reply).toHaveBeenCalledTimes(1)
      expect(deps.line.reply.mock.calls[0]?.[1]).toContain('忙碌')
      expect(recordedBotReply(deps)).toMatchObject({ failure: 'timeout' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('Claude API 出錯：回忙碌，記 model_error', async () => {
    const deps = createDeps()
    deps.askAssistant.mockRejectedValue(new Error('overloaded'))

    expect(await handleAiJob(job, deps)).toEqual({ status: 'busy', replyStatus: 'replied' })
    expect(recordedBotReply(deps)).toMatchObject({ failure: 'model_error' })
  })

  it('第一步寫入旅客訊息就失敗：也回忙碌，再把錯誤丟出去', async () => {
    const deps = createDeps()
    deps.chatStore.recordUserMessage.mockRejectedValue(new Error('db down'))

    await expect(handleAiJob(job, deps)).rejects.toThrow('db down')
    expect(deps.line.reply).toHaveBeenCalledTimes(1)
    expect(deps.line.reply.mock.calls[0]?.[1]).toContain('忙碌')
  })

  it('已經回覆過，之後寫紀錄失敗：不再送忙碌訊息（旅客不會收到兩則）', async () => {
    const deps = createDeps({ pushAllowlist: ['U-guest'] })
    deps.chatStore.recordBotReply.mockRejectedValue(new Error('db down'))

    await expect(handleAiJob(job, deps)).rejects.toThrow('db down')
    expect(deps.line.reply).toHaveBeenCalledTimes(1)
    expect(deps.line.push).not.toHaveBeenCalled()
  })

  it('次數用完的回覆送出後寫紀錄失敗：也不再送忙碌訊息', async () => {
    const deps = createDeps()
    deps.chatStore.reserveDailyReply.mockResolvedValue(false)
    deps.chatStore.recordBotReply.mockRejectedValue(new Error('db down'))

    await expect(handleAiJob(job, deps)).rejects.toThrow('db down')
    expect(deps.line.reply).toHaveBeenCalledTimes(1)
  })

  it('資料庫等其他錯誤：盡量回忙碌，再把錯誤丟出去', async () => {
    const deps = createDeps()
    deps.chatStore.reserveDailyReply.mockRejectedValue(new Error('db down'))

    await expect(handleAiJob(job, deps)).rejects.toThrow('db down')
    expect(deps.line.reply.mock.calls[0]?.[1]).toContain('忙碌')
  })
})

describe('handleAiJob：Reply 失敗時', () => {
  it('replyToken 失效、在白名單：改用 Push', async () => {
    const deps = createDeps({ pushAllowlist: ['U-guest'] })
    deps.line.reply.mockResolvedValue('expired')

    expect(await handleAiJob(job, deps)).toEqual({ status: 'answered', replyStatus: 'pushed' })
    expect(deps.line.push).toHaveBeenCalledWith('U-guest', '幫您找到 1 團')
    expect(deps.chatStore.saveShownTours).toHaveBeenCalled()
  })

  it('replyToken 失效、不在白名單：不 Push，也不算看過這些團', async () => {
    const deps = createDeps()
    deps.line.reply.mockResolvedValue('expired')

    expect(await handleAiJob(job, deps)).toEqual({
      status: 'answered',
      replyStatus: 'undelivered',
    })
    expect(deps.line.push).not.toHaveBeenCalled()
    expect(deps.chatStore.saveShownTours).not.toHaveBeenCalled()
  })

  it('Reply 其他錯誤：不改用 Push（可能已經送到，避免收到兩次）', async () => {
    const deps = createDeps({ pushAllowlist: ['U-guest'] })
    deps.line.reply.mockRejectedValue(new Error('500'))

    expect(await handleAiJob(job, deps)).toEqual({ status: 'answered', replyStatus: 'failed' })
    expect(deps.line.push).not.toHaveBeenCalled()
  })
})
