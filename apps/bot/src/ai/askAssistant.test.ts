import type { TourSummary } from '@travel/core'
import type { CreateMessage, ModelResponse } from '@travel/llm'
import { describe, expect, it, vi } from 'vitest'
import { createAskAssistant, type AskAssistantDependencies } from './askAssistant.js'

// 真的跑 answerMessage 的工具迴圈，只把 Claude、資料庫換成假的

const NOW = new Date('2026-12-22T04:00:00.000Z') // 台北 12/22（週二）12:00

const tour: TourSummary = {
  id: '11111111-1111-4111-8111-111111111111',
  slug: 'nordic-aurora',
  name: '北歐極光 10 天',
  area: '歐洲',
  country: '芬蘭',
  region: '北歐',
  destinations: ['羅瓦涅米'],
  days: 10,
  type: '團體',
  tags: [],
  summary: '',
  coverImageUrl: null,
  isHot: false,
  isPromo: false,
  isSample: false,
  priceFrom: 159900,
  nextDeparture: { id: 'd1', departDate: '2027-01-18', price: 159900, seatsLeft: 6 },
}

// 假的 Claude 回應：只填工具迴圈會讀的欄位。content 用 SDK 的型別檢查（Codex review：不用 as 繞過）
type Content = ModelResponse['content']

function response(content: Content, stopReason: 'tool_use' | 'end_turn'): ModelResponse {
  return {
    content,
    stop_reason: stopReason,
    usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 80 },
  }
}

function textBlock(text: string): Content[number] {
  return { type: 'text', text, citations: null }
}

const searchCall = response(
  [
    {
      type: 'tool_use',
      id: 'call-1',
      name: 'search_tours',
      input: { area: '歐洲', month: 1 },
      caller: { type: 'direct' },
    },
  ],
  'tool_use',
)
const finalReply = response(
  [
    textBlock(
      JSON.stringify({ intent: 'search_tours', message: '幫您找到 1 團：', tourIds: [tour.id] }),
    ),
  ],
  'end_turn',
)

function setup() {
  const createMessage = vi.fn<CreateMessage>()
  createMessage.mockResolvedValueOnce(searchCall).mockResolvedValueOnce(finalReply)
  const deps = {
    createMessage,
    catalog: {
      searchTours: vi.fn(async () => [tour]),
      getTourDetail: vi.fn(async () => null),
      listFaqs: vi.fn(async () => []),
      listPlaces: vi.fn(async () => ['芬蘭', '羅瓦涅米']),
    },
    recordSearch: vi.fn<AskAssistantDependencies['recordSearch']>(async () => {}),
    model: 'claude-haiku-5-5',
    maxToolRounds: 3,
  } satisfies AskAssistantDependencies
  const askAssistant = createAskAssistant(deps)
  const request = {
    userId: 'U-guest',
    userText: '1 月有歐洲團嗎？',
    recentTours: [],
    recentMessages: [],
    recentSearches: [],
    now: NOW,
    signal: new AbortController().signal,
  }
  return { deps, askAssistant, request }
}

describe('createAskAssistant', () => {
  it('回傳組好的回覆，並帶上實際顯示的團（id＋名稱）', async () => {
    const { askAssistant, request } = setup()
    const result = await askAssistant(request)

    expect(result.intent).toBe('search_tours')
    expect(result.text).toContain('NT$ 159,900')
    expect(result.shownTours).toEqual([{ tourId: tour.id, name: '北歐極光 10 天' }])
  })

  it('資料庫的地點清單有放進系統提示', async () => {
    const { deps, askAssistant, request } = setup()
    await askAssistant(request)

    const system = deps.createMessage.mock.calls[0]?.[0].system
    expect(JSON.stringify(system)).toContain('芬蘭、羅瓦涅米')
  })

  it('記下 AI 呼叫了哪些工具、用什麼參數', async () => {
    const { askAssistant, request } = setup()
    const result = await askAssistant(request)

    expect(result.toolCalls).toEqual([{ name: 'search_tours', input: { area: '歐洲', month: 1 } }])
  })

  it('搜尋條件寫進 search_history（帶旅客 userId）', async () => {
    const { deps, askAssistant, request } = setup()
    await askAssistant(request)

    expect(deps.recordSearch).toHaveBeenCalledWith(
      'U-guest',
      expect.objectContaining({ area: '歐洲', month: 1 }),
    )
  })

  it('取消訊號傳給 Claude 呼叫；月份規則用台北今天', async () => {
    const { deps, askAssistant, request } = setup()
    await askAssistant(request)

    expect(deps.createMessage.mock.calls[0]?.[1]).toEqual({ signal: request.signal })
    // 12 月問「1 月」→ 查 2027-01
    expect(deps.catalog.searchTours).toHaveBeenCalledWith(
      expect.objectContaining({ month: '2027-01' }),
    )
  })

  it('旅客問得不清楚：列出最近看過的團讓他選', async () => {
    const { deps, askAssistant, request } = setup()
    deps.createMessage.mockReset()
    deps.createMessage.mockResolvedValueOnce(
      response(
        [textBlock(JSON.stringify({ intent: 'clarify', message: '', tourIds: [] }))],
        'end_turn',
      ),
    )
    const result = await askAssistant({
      ...request,
      recentTours: [{ tourId: tour.id, name: '北歐極光 10 天', viewedAt: NOW.toISOString() }],
    })

    expect(result.text).toContain('1. 北歐極光 10 天')
  })

  it('把對話記憶交給 Claude：之前的對話放在這則訊息前面，搜尋紀錄和看過的團放進系統提示', async () => {
    const { deps, askAssistant, request } = setup()
    await askAssistant({
      ...request,
      userText: '那團還有位子嗎？',
      recentMessages: [
        { role: 'user', text: '有歐洲團嗎？', intent: null },
        {
          role: 'bot',
          text: '北歐極光 10 天（10 天）\n最近一梯 2027/1/18｜NT$ 159,900｜剩 6 位',
          intent: 'search_tours',
        },
      ],
      recentTours: [{ tourId: tour.id, name: tour.name, viewedAt: NOW.toISOString() }],
      // UTC 12/21 16:30 是台北 12/22 00:30：日期要用台北時間
      recentSearches: [
        { filter: { area: '歐洲' }, searchedAt: new Date('2026-12-21T16:30:00.000Z') },
      ],
    })

    const params = deps.createMessage.mock.calls[0]?.[0]
    expect(params?.messages).toEqual([
      { role: 'user', content: '有歐洲團嗎？' },
      { role: 'assistant', content: '（已顯示這些行程）\n1. 北歐極光 10 天（10 天）' },
      { role: 'user', content: '那團還有位子嗎？' },
    ])
    const systemPrompt = JSON.stringify(params?.system)
    expect(systemPrompt).toContain(`北歐極光 10 天｜id: ${tour.id}`)
    expect(systemPrompt).toContain('12/22 歐洲')
    // 舊價格不能出現在送給 Claude 的任何地方
    expect(JSON.stringify(params)).not.toContain('159,900')
  })

  it('AI 沒介紹任何團：shownTours 是空的', async () => {
    const { deps, askAssistant, request } = setup()
    deps.createMessage.mockReset()
    deps.createMessage.mockResolvedValueOnce(
      response(
        [textBlock(JSON.stringify({ intent: 'off_topic', message: '', tourIds: [] }))],
        'end_turn',
      ),
    )
    const result = await askAssistant(request)

    expect(result.intent).toBe('off_topic')
    expect(result.shownTours).toEqual([])
    expect(result.toolCalls).toEqual([])
  })
})
