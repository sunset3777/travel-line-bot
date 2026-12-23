import { describe, expect, it, vi } from 'vitest'
import {
  answerMessage,
  SEARCH_REMINDER,
  type AnswerInput,
  type CreateMessage,
  type ModelResponse,
} from './assistantTurn.js'
import { FALLBACK_TEXT, HANDOFF_IN_BUSINESS_HOURS, NO_TOURS_FOUND } from './replyTexts.js'
import { createToolSession } from './tools.js'
import {
  finalReply,
  makeFaq,
  makeModelResponse,
  makeTourDetail,
  makeTourSummary,
  toolCall,
} from './test/fixtures.js'

const faqs = [makeFaq({ id: 'faq-1' })]

// 依序回傳準備好的回應，模擬 Claude（不花額度、結果固定）
function fakeClaude(...responses: ModelResponse[]) {
  const createMessage = vi.fn<CreateMessage>()
  for (const response of responses) createMessage.mockResolvedValueOnce(response)
  return createMessage
}

function setup(createMessage: CreateMessage) {
  const session = createToolSession({
    catalog: {
      searchTours: async () => [makeTourSummary({ id: 't1', name: '北歐極光' })],
      getTourDetail: async () => null,
    },
    today: '2026-12-10',
    recordSearch: async () => {},
  })
  const input: AnswerInput = {
    createMessage,
    model: 'claude-haiku-5-5',
    maxToolRounds: 3,
    session,
    userText: '1 月有什麼歐洲團？',
    history: [],
    faqs,
    places: ['芬蘭', '北歐'],
    recentTours: [],
    recentSearches: [],
    today: '2026-12-10',
    isBusinessHours: true,
  }
  return { input }
}

describe('answerMessage', () => {
  it('工具 → 最後回覆：價格由程式組字，不是 AI 寫的', async () => {
    const createMessage = fakeClaude(
      toolCall('call-1', 'search_tours', { area: '歐洲', month: 1 }),
      finalReply({ intent: 'search_tours', message: '幫您找到 1 團：', tourIds: ['T1'] }),
    )
    const { input } = setup(createMessage)

    const answer = await answerMessage(input)

    expect(answer.intent).toBe('search_tours')
    expect(answer.text).toContain('幫您找到 1 團：')
    expect(answer.text).toContain('NT$ 159,900')
    expect(answer.failure).toBeUndefined()
    expect(createMessage).toHaveBeenCalledTimes(2)
  })

  it('第二次呼叫 Claude 時帶上 AI 的工具請求和工具結果', async () => {
    const createMessage = fakeClaude(
      toolCall('call-1', 'search_tours', { month: 1 }),
      finalReply({ intent: 'search_tours', message: '', tourIds: ['T1'] }),
    )
    const { input } = setup(createMessage)

    await answerMessage(input)

    const secondRequest = createMessage.mock.calls[1]?.[0]
    const messages = secondRequest?.messages ?? []
    expect(messages.map((message) => message.role)).toEqual(['user', 'assistant', 'user'])
    expect(messages[2]?.content).toEqual([
      expect.objectContaining({ type: 'tool_result', tool_use_id: 'call-1', is_error: false }),
    ])
  })

  it('每次呼叫都帶工具定義、System Prompt、結構化輸出格式、AbortSignal', async () => {
    const createMessage = fakeClaude(finalReply({ intent: 'off_topic', message: '', tourIds: [] }))
    const { input } = setup(createMessage)
    const controller = new AbortController()

    await answerMessage({ ...input, signal: controller.signal })

    const [params, options] = createMessage.mock.calls[0] ?? []
    expect(params?.model).toBe('claude-haiku-5-5')
    expect(params?.tools?.map((tool) => ('name' in tool ? tool.name : ''))).toContain(
      'search_tours',
    )
    expect(params?.system).toHaveLength(2)
    expect(params?.output_config?.format?.type).toBe('json_schema')
    expect(options?.signal).toBe(controller.signal)
  })

  it('對話記憶放在這則訊息前面', async () => {
    const createMessage = fakeClaude(finalReply({ intent: 'off_topic', message: '', tourIds: [] }))
    const { input } = setup(createMessage)

    await answerMessage({
      ...input,
      history: [
        { role: 'user', content: '你好' },
        { role: 'assistant', content: '您好！' },
      ],
    })

    const messages = createMessage.mock.calls[0]?.[0].messages ?? []
    expect(messages.map((message) => message.content)).toEqual([
      '你好',
      '您好！',
      '1 月有什麼歐洲團？',
    ])
  })

  it('查 1 月沒結果，AI 說「1 月沒有」不會被數字檢查丟掉', async () => {
    const createMessage = fakeClaude(
      toolCall('call-1', 'search_tours', { month: 1 }),
      finalReply({ intent: 'search_tours', message: '2027 年 1 月沒有歐洲團', tourIds: [] }),
    )
    const { input } = setup(createMessage)
    const emptySession = createToolSession({
      catalog: { searchTours: async () => [], getTourDetail: async () => null },
      today: '2026-12-10',
      recordSearch: async () => {},
    })

    const answer = await answerMessage({ ...input, session: emptySession })

    expect(answer.text).toBe('2027 年 1 月沒有歐洲團')
    expect(answer.messageDropped).toBe(false)
  })

  it('呼叫 request_human 且 intent 是 handoff → 回傳原因，交給 Worker 轉真人', async () => {
    const createMessage = fakeClaude(
      toolCall('call-1', 'request_human', { reason: '詢問取消費用' }),
      finalReply({ intent: 'handoff', message: '', tourIds: [] }),
    )
    const { input } = setup(createMessage)

    const answer = await answerMessage(input)

    expect(answer.handoffReason).toBe('詢問取消費用')
    expect(answer.text).toBe(HANDOFF_IN_BUSINESS_HOURS)
  })

  it('intent 是 handoff 但沒呼叫 request_human → 不能說已轉接，改回專人確認文字', async () => {
    const createMessage = fakeClaude(finalReply({ intent: 'handoff', message: '', tourIds: [] }))
    const { input } = setup(createMessage)

    const answer = await answerMessage(input)

    expect(answer).toMatchObject({
      text: FALLBACK_TEXT,
      failure: 'handoff_not_requested',
      handoffReason: null,
    })
  })

  it('呼叫了 request_human 但最後回覆沒通過檢查 → 不轉真人', async () => {
    const createMessage = fakeClaude(
      toolCall('call-1', 'request_human', { reason: '詢問取消費用' }),
      // 編了一個沒查過的行程 id → unknown_tour_id
      finalReply({ intent: 'handoff', message: '', tourIds: ['T9'] }),
    )
    const { input } = setup(createMessage)

    const answer = await answerMessage(input)

    expect(answer).toMatchObject({ text: FALLBACK_TEXT, handoffReason: null })
  })

  it('工具超過上限輪數還在要工具 → 改回專人確認文字，不再呼叫 Claude', async () => {
    const createMessage = fakeClaude(
      toolCall('c1', 'search_tours', {}),
      toolCall('c2', 'search_tours', {}),
      toolCall('c3', 'search_tours', {}),
      toolCall('c4', 'search_tours', {}),
    )
    const { input } = setup(createMessage)

    const answer = await answerMessage(input)

    expect(answer).toMatchObject({
      text: FALLBACK_TEXT,
      intent: null,
      failure: 'too_many_tool_rounds',
    })
    expect(createMessage).toHaveBeenCalledTimes(4)
  })

  it.each([
    ['refusal', 'model_stopped'],
    ['max_tokens', 'model_stopped'],
  ] as const)('stop_reason 是 %s → 專人確認文字', async (stopReason, failure) => {
    const createMessage = fakeClaude(makeModelResponse([{ type: 'text', text: '{' }], stopReason))
    const { input } = setup(createMessage)

    const answer = await answerMessage(input)

    expect(answer).toMatchObject({ text: FALLBACK_TEXT, failure })
  })

  it('最後回覆不是 JSON → invalid_format', async () => {
    const createMessage = fakeClaude(
      makeModelResponse([{ type: 'text', text: '你好' }], 'end_turn'),
    )
    const { input } = setup(createMessage)

    const answer = await answerMessage(input)

    expect(answer).toMatchObject({ text: FALLBACK_TEXT, failure: 'invalid_format' })
  })

  it('AI 回了工具結果裡沒有的行程 ID → unknown_tour_id', async () => {
    const createMessage = fakeClaude(
      toolCall('call-1', 'search_tours', {}),
      finalReply({ intent: 'search_tours', message: '', tourIds: ['made-up-id'] }),
    )
    const { input } = setup(createMessage)

    const answer = await answerMessage(input)

    expect(answer).toMatchObject({ text: FALLBACK_TEXT, failure: 'unknown_tour_id' })
  })

  it('Claude API 出錯（例如逾時被取消）→ 直接丟出，由 Worker 回「系統忙碌」', async () => {
    const createMessage = vi.fn<CreateMessage>().mockRejectedValue(new Error('aborted'))
    const { input } = setup(createMessage)

    await expect(answerMessage(input)).rejects.toThrow('aborted')
  })

  it('累加每一輪的 token 用量（成本追蹤）', async () => {
    const createMessage = fakeClaude(
      toolCall('call-1', 'search_tours', {}),
      finalReply({ intent: 'search_tours', message: '', tourIds: ['T1'] }),
    )
    const { input } = setup(createMessage)

    const answer = await answerMessage(input)

    expect(answer.usage).toEqual({ inputTokens: 200, outputTokens: 40, cacheReadTokens: 160 })
  })
})

describe('answerMessage：查過細節的單一團改用細節卡', () => {
  const TOUR_ID = '22222222-2222-4222-8222-222222222222'

  it('AI 查了細節但 intent 填 search_tours → 顯示所有梯次，intent 回 tour_detail', async () => {
    const createMessage = fakeClaude(
      toolCall('call-1', 'search_tours', { place: '北海道' }),
      toolCall('call-2', 'get_tour_detail', { tourId: 'T1' }),
      finalReply({ intent: 'search_tours', message: '出發日期如下', tourIds: ['T1'] }),
    )
    const session = createToolSession({
      catalog: {
        searchTours: async () => [makeTourSummary({ id: TOUR_ID })],
        getTourDetail: async (tourId) =>
          tourId === TOUR_ID
            ? makeTourDetail({
                id: TOUR_ID,
                departures: [
                  {
                    id: 'd1',
                    departDate: '2027-01-19',
                    returnDate: '2027-01-23',
                    price: 42900,
                    totalSeats: 20,
                    seatsLeft: 6,
                  },
                  {
                    id: 'd2',
                    departDate: '2027-02-16',
                    returnDate: '2027-02-20',
                    price: 44900,
                    totalSeats: 20,
                    seatsLeft: 8,
                  },
                ],
              })
            : null,
      },
      today: '2026-12-10',
      recordSearch: async () => {},
    })
    const { input } = setup(createMessage)

    const answer = await answerMessage({ ...input, session })

    expect(answer.failure).toBeUndefined()
    expect(answer.intent).toBe('tour_detail')
    expect(answer.reply?.intent).toBe('tour_detail')
    expect(answer.text).toContain('可報名梯次：')
    expect(answer.text).toContain('2027/1/19')
    expect(answer.text).toContain('2027/2/16')
  })
})

describe('answerMessage：FAQ 短編號', () => {
  it('AI 回 F1 → reply.faqId 換回資料庫 id，顯示 FAQ 原文', async () => {
    const createMessage = fakeClaude(
      finalReply({ intent: 'faq', message: '', tourIds: [], faqId: 'F1' }),
    )
    const { input } = setup(createMessage)

    const answer = await answerMessage(input)

    expect(answer.failure).toBeUndefined()
    expect(answer.reply?.faqId).toBe('faq-1')
    expect(answer.text).toContain(faqs[0]?.answer ?? '')
  })

  it('AI 回資料庫的長 id（不是短編號）→ unknown_faq_id', async () => {
    const createMessage = fakeClaude(
      finalReply({ intent: 'faq', message: '', tourIds: [], faqId: 'faq-1' }),
    )
    const { input } = setup(createMessage)

    expect((await answerMessage(input)).failure).toBe('unknown_faq_id')
  })
})

describe('answerMessage：行程短編號', () => {
  const TOUR_ID = '33333333-3333-4333-8333-333333333333'

  function setupWithRecentTour(createMessage: CreateMessage) {
    const { input } = setup(createMessage)
    const session = createToolSession({
      catalog: {
        searchTours: async () => [makeTourSummary({ id: TOUR_ID })],
        getTourDetail: async (tourId) =>
          tourId === TOUR_ID ? makeTourDetail({ id: TOUR_ID }) : null,
      },
      today: '2026-12-10',
      recordSearch: async () => {},
    })
    return { ...input, session, recentTours: [{ id: TOUR_ID, name: '北歐極光' }] }
  }

  it('AI 從頭到尾看不到資料庫的長 id，只看到 T1；最後的 reply 換回真正的 id', async () => {
    const createMessage = fakeClaude(
      toolCall('call-1', 'search_tours', {}),
      finalReply({ intent: 'search_tours', message: '', tourIds: ['T1'] }),
    )

    const answer = await answerMessage(setupWithRecentTour(createMessage))

    const everythingSent = JSON.stringify(createMessage.mock.calls.map(([params]) => params))
    expect(everythingSent).not.toContain(TOUR_ID)
    expect(everythingSent).toContain('北歐極光｜id: T1')
    expect(answer.failure).toBeUndefined()
    expect(answer.reply?.tourIds).toEqual([TOUR_ID])
  })

  it('「最近看過的團」的編號可以直接查細節（追問「那團」）', async () => {
    const createMessage = fakeClaude(
      toolCall('call-1', 'get_tour_detail', { tourId: 'T1' }),
      finalReply({ intent: 'tour_detail', message: '', tourIds: ['T1'] }),
    )

    const answer = await answerMessage(setupWithRecentTour(createMessage))

    expect(answer).toMatchObject({ intent: 'tour_detail', reply: { tourIds: [TOUR_ID] } })
  })

  it('最近看過、但這一輪沒查過的團不能直接介紹（價格、名額可能變了）', async () => {
    const recommendsFromMemory = finalReply({
      intent: 'search_tours',
      message: '',
      tourIds: ['T1'],
    })
    const createMessage = fakeClaude(recommendsFromMemory, recommendsFromMemory)

    const answer = await answerMessage(setupWithRecentTour(createMessage))

    expect(answer.failure).toBe('search_not_called')
  })

  it.each(['27900', TOUR_ID])('AI 回的不是短編號（%s）→ unknown_tour_id', async (tourId) => {
    // eval 發現（2026-12-23）：AI 把價格 27900 寫進 tourIds
    const createMessage = fakeClaude(
      toolCall('call-1', 'search_tours', {}),
      finalReply({ intent: 'search_tours', message: '', tourIds: [tourId, 'T1'] }),
    )

    const answer = await answerMessage(setupWithRecentTour(createMessage))

    expect(answer).toMatchObject({ text: FALLBACK_TEXT, failure: 'unknown_tour_id' })
  })
})

describe('answerMessage：回傳實際顯示的行程', () => {
  it('AI 給 6 團、要的團排第 6 個 → reply.tourIds 只有前 5 團（第 6 團不算有介紹）', async () => {
    const tourIds = ['a1', 'a2', 'a3', 'a4', 'a5', 'wanted']
    const createMessage = fakeClaude(
      toolCall('call-1', 'search_tours', {}),
      finalReply({
        intent: 'search_tours',
        message: '',
        tourIds: ['T1', 'T2', 'T3', 'T4', 'T5', 'T6'],
      }),
    )
    const session = createToolSession({
      catalog: {
        searchTours: async () => tourIds.map((id) => makeTourSummary({ id, name: id })),
        getTourDetail: async () => null,
      },
      today: '2026-12-10',
      recordSearch: async () => {},
    })
    const { input } = setup(createMessage)

    const answer = await answerMessage({ ...input, session })

    expect(answer.reply?.tourIds).toEqual(['a1', 'a2', 'a3', 'a4', 'a5'])
    expect(answer.text).not.toContain('wanted（')
  })
})

describe('answerMessage：說是搜尋結果，就一定要真的查過', () => {
  // 2026-12-23 LINE 實測：「有去東京的團嗎」AI 沒呼叫 search_tours 就回 0 團，
  // 旅客看到「目前沒有符合條件的行程」，但東京團還有位子
  const saysNothingFound = finalReply({ intent: 'search_tours', message: '', tourIds: [] })

  it('沒查就說沒有 → 要求 AI 先查，旅客收到查到的團', async () => {
    const createMessage = fakeClaude(
      saysNothingFound,
      toolCall('call-1', 'search_tours', { place: '北歐' }),
      finalReply({ intent: 'search_tours', message: '', tourIds: ['T1'] }),
    )
    const { input } = setup(createMessage)

    const answer = await answerMessage(input)

    expect(answer.text).toContain('北歐極光')
    expect(answer.failure).toBeUndefined()
    expect(answer.remindedToSearch).toBe(true)
    const secondMessages = createMessage.mock.calls[1]?.[0].messages ?? []
    expect(secondMessages.map((message) => message.role)).toEqual(['user', 'assistant', 'user'])
    expect(secondMessages[2]?.content).toBe(SEARCH_REMINDER)
  })

  it('要求過還是不查 → search_not_called，請專人確認，不能說沒有', async () => {
    const createMessage = fakeClaude(saysNothingFound, saysNothingFound)
    const { input } = setup(createMessage)

    const answer = await answerMessage(input)

    expect(answer.failure).toBe('search_not_called')
    expect(answer.text).toBe(FALLBACK_TEXT)
    expect(createMessage).toHaveBeenCalledTimes(2)
  })

  it('search_tours 參數錯誤（其實沒查到資料庫）也算沒查', async () => {
    const createMessage = fakeClaude(
      toolCall('call-1', 'search_tours', { month: 13 }),
      saysNothingFound,
      saysNothingFound,
    )
    const { input } = setup(createMessage)

    expect((await answerMessage(input)).failure).toBe('search_not_called')
  })

  it('提醒也算一輪：到達呼叫上限就不再提醒', async () => {
    const createMessage = fakeClaude(saysNothingFound)
    const { input } = setup(createMessage)

    const answer = await answerMessage({ ...input, maxToolRounds: 0 })

    expect(answer.failure).toBe('search_not_called')
    expect(createMessage).toHaveBeenCalledTimes(1)
  })

  it('真的查過、沒有結果 → 照常說沒有，不多呼叫一次', async () => {
    const createMessage = fakeClaude(
      toolCall('call-1', 'search_tours', { place: '法國' }),
      saysNothingFound,
    )
    const { input } = setup(createMessage)

    const answer = await answerMessage(input)

    expect(answer.text).toBe(NO_TOURS_FOUND)
    expect(answer.remindedToSearch).toBe(false)
    expect(createMessage).toHaveBeenCalledTimes(2)
  })

  it('FAQ 等不需要查行程的回答不受影響', async () => {
    const createMessage = fakeClaude(
      finalReply({ intent: 'faq', message: '', tourIds: [], faqId: 'F1' }),
    )
    const { input } = setup(createMessage)

    expect((await answerMessage(input)).remindedToSearch).toBe(false)
    expect(createMessage).toHaveBeenCalledTimes(1)
  })
})
