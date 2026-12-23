import { todayInTaipei, type Catalog, type ToolCallLog } from '@travel/core'
import {
  answerMessage,
  buildHistory,
  createToolSession,
  type CreateMessage,
  type SearchToursInput,
  type ToolSession,
} from '@travel/llm'
import { isBusinessHours } from './businessHours.js'
import type { AssistantRequest, AssistantResult } from './handleAiJob.js'

// handleAiJob 的 askAssistant 真實版：把 packages/llm 的工具迴圈接上資料庫和 Claude
// Claude、資料庫一樣從外面傳進來，測試用假的

export type AskAssistantDependencies = {
  // 正式環境傳 (params, options) => client.messages.create(params, options)
  createMessage: CreateMessage
  catalog: Pick<Catalog, 'searchTours' | 'getTourDetail' | 'listFaqs' | 'listPlaces'>
  // 寫 search_history（chatStore.recordSearch）
  recordSearch: (userId: string, filter: SearchToursInput) => Promise<void>
  model: string
  maxToolRounds: number
}

export function createAskAssistant(deps: AskAssistantDependencies) {
  return async function askAssistant(request: AssistantRequest): Promise<AssistantResult> {
    const today = todayInTaipei(request.now)
    const toolCalls: ToolCallLog[] = []
    const session = recordToolCalls(
      createToolSession({
        catalog: deps.catalog,
        today,
        recordSearch: (filter) => deps.recordSearch(request.userId, filter),
      }),
      toolCalls,
    )

    const [faqs, places] = await Promise.all([deps.catalog.listFaqs(), deps.catalog.listPlaces()])
    const answer = await answerMessage({
      createMessage: deps.createMessage,
      model: deps.model,
      maxToolRounds: deps.maxToolRounds,
      signal: request.signal,
      session,
      userText: request.userText,
      history: buildHistory(request.recentMessages),
      faqs,
      places,
      // 資料庫存的是 tourId（加上看過的時間），llm 只要 id 和名稱
      recentTours: request.recentTours.map(({ tourId, name }) => ({ id: tourId, name })),
      recentSearches: request.recentSearches.map(({ filter, searchedAt }) => ({
        filter,
        searchedOn: todayInTaipei(searchedAt),
      })),
      today,
      isBusinessHours: isBusinessHours(request.now),
    })

    return {
      ...answer,
      shownTours: findShownTours(answer.reply?.tourIds ?? [], session),
      toolCalls,
    }
  }
}

// answer.reply.tourIds 已經是「實際顯示給旅客的團」；名稱從這一輪工具查到的資料找
function findShownTours(tourIds: string[], session: ToolSession) {
  const { tours, details } = session.toolResults
  const nameById = new Map([...tours, ...details].map((tour) => [tour.id, tour.name]))
  return tourIds.flatMap((tourId) => {
    const name = nameById.get(tourId)
    return name === undefined ? [] : [{ tourId, name }]
  })
}

// 包一層 runTool：記下 AI 呼叫了哪些工具、參數是什麼（寫進 chat_logs.tool_calls）
function recordToolCalls(session: ToolSession, toolCalls: ToolCallLog[]): ToolSession {
  return {
    ...session,
    runTool: (name, input) => {
      toolCalls.push({ name, input })
      return session.runTool(name, input)
    },
  }
}
