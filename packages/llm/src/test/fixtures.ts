import type { Faq, TourDetail, TourSummary } from '@travel/core'
import type { ModelResponse } from '../assistantTurn.js'

// 測試用假資料。只寫測試在意的欄位，其他給固定值

export function makeTourSummary(overrides: Partial<TourSummary> & { id: string }): TourSummary {
  return {
    slug: overrides.id,
    name: '北歐極光',
    area: '歐洲',
    country: '芬蘭',
    region: '北歐',
    destinations: [],
    days: 10,
    type: '團體',
    tags: [],
    summary: '',
    coverImageUrl: null,
    isHot: false,
    isPromo: false,
    isSample: false,
    priceFrom: 159900,
    nextDeparture: {
      id: `${overrides.id}-d1`,
      departDate: '2027-01-18',
      price: 159900,
      seatsLeft: 6,
    },
    ...overrides,
  }
}

export function makeTourDetail(overrides: Partial<TourDetail> & { id: string }): TourDetail {
  return {
    slug: overrides.id,
    name: '北歐極光',
    area: '歐洲',
    country: '芬蘭',
    region: '北歐',
    destinations: [],
    days: 10,
    type: '團體',
    tags: [],
    summary: '',
    coverImageUrl: null,
    isHot: false,
    isPromo: false,
    isSample: false,
    description: '',
    officialUrl: null,
    itinerary: [],
    departures: [
      {
        id: `${overrides.id}-d1`,
        departDate: '2027-01-18',
        returnDate: '2027-01-27',
        price: 159900,
        totalSeats: 20,
        seatsLeft: 6,
      },
    ],
    ...overrides,
  }
}

export function makeFaq(overrides: Partial<Faq> & { id: string }): Faq {
  return {
    category: '報名',
    question: '怎麼報名？',
    answer: '請來電或到門市報名。',
    isSample: false,
    ...overrides,
  }
}

// 假的 Claude 回應：只填工具迴圈會讀的欄位（content、stop_reason、usage）
type FakeBlock =
  { type: 'text'; text: string } | { type: 'tool_use'; id: string; name: string; input: unknown }

export function makeModelResponse(
  blocks: FakeBlock[],
  stopReason: ModelResponse['stop_reason'],
): ModelResponse {
  return {
    content: blocks.map((block) =>
      block.type === 'text'
        ? { ...block, citations: null }
        : { ...block, caller: { type: 'direct' } },
    ),
    stop_reason: stopReason,
    usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 80 },
  }
}

// AI 呼叫一個工具
export function toolCall(id: string, name: string, input: unknown): ModelResponse {
  return makeModelResponse([{ type: 'tool_use', id, name, input }], 'tool_use')
}

// AI 的最後回覆（structured output：text block 裡是 JSON）
export function finalReply(reply: unknown): ModelResponse {
  return makeModelResponse([{ type: 'text', text: JSON.stringify(reply) }], 'end_turn')
}
