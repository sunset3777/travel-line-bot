import type Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import type { Faq } from '@travel/core'
import {
  assistantReplySchema,
  checkAssistantReply,
  preferDetailWhenLookedUp,
  type AssistantReply,
  type ReplyCheckFailure,
  type ReplyIntent,
} from './assistantReply.js'
import type { PastSearch } from './chatMemory.js'
import { buildFaqIdByCode } from './faqCodes.js'
import { renderReply, type RecentTour } from './renderReply.js'
import { FALLBACK_TEXT } from './replyTexts.js'
import { buildSystemPrompt } from './systemPrompt.js'
import { toolDefinitions, type ToolSession } from './tools.js'
import type { TourCodes } from './tourCodes.js'

// 工具迴圈：呼叫 Claude → 它要工具就執行、把結果送回去 → 直到它給出最後回覆（或超過輪數）
// 最後回覆再經過 checkAssistantReply（格式、ID）和 renderReply（程式組字），才變成要送給旅客的文字

// Haiku 5.5 預設會先思考（adaptive thinking），思考也算在 max_tokens 裡，所以留寬一點
const MAX_OUTPUT_TOKENS = 4096
// 結構化輸出：要求 Claude 最後一定回 assistantReplySchema 形狀的 JSON
const REPLY_FORMAT = zodOutputFormat(assistantReplySchema)

// AI 沒查資料庫就回「沒有這種行程」時，用這段話要求它先查。
// 不強制每則訊息都先查：問 FAQ、找真人不需要查行程，強制只會變慢、變貴
export const SEARCH_REMINDER =
  '（系統檢查，不是旅客說的話）你還沒有用 search_tours 查資料庫，不能說有沒有這種行程。先依旅客最後一則訊息呼叫 search_tours，再根據結果回覆。'

// 工具迴圈只讀這三個欄位。用 Pick 縮小型別，測試的假回應只要填這些
export type ModelResponse = Pick<Anthropic.Message, 'content' | 'stop_reason'> & {
  usage: Pick<Anthropic.Usage, 'input_tokens' | 'output_tokens' | 'cache_read_input_tokens'>
}

// 呼叫 Claude 的函式從外面傳進來（依賴注入）：
// 正式環境傳 (params, options) => client.messages.create(params, options)；測試傳假的，不花額度
export type CreateMessage = (
  params: Anthropic.MessageCreateParamsNonStreaming,
  options?: { signal?: AbortSignal },
) => Promise<ModelResponse>

export type TokenUsage = { inputTokens: number; outputTokens: number; cacheReadTokens: number }

export type AnswerInput = {
  createMessage: CreateMessage
  model: string
  maxToolRounds: number
  // 逾時用：Worker 到截止時間就 abort，Claude 呼叫會被取消並丟出錯誤
  signal?: AbortSignal
  session: ToolSession
  // 旅客這則訊息（已遮罩個資）
  userText: string
  // 之前的對話（buildHistory 組），放在這則訊息前面
  history: Anthropic.MessageParam[]
  faqs: Faq[]
  // 資料庫裡有的地名，AI 查行程時從這裡選
  places: string[]
  recentTours: RecentTour[]
  // 最近的搜尋條件，新的在前
  recentSearches: PastSearch[]
  today: string
  isBusinessHours: boolean
}

export type AnswerFailure =
  | ReplyCheckFailure
  | 'too_many_tool_rounds'
  | 'model_stopped'
  // intent 是 handoff，但 AI 沒呼叫 request_human（不能告訴旅客「已轉接」）
  | 'handoff_not_requested'
  // intent 是 search_tours，但 AI 提醒後仍沒查過資料庫（不能告訴旅客「沒有」）
  | 'search_not_called'

export type Answer = {
  // 要送給旅客的文字
  text: string
  // 通過檢查的意圖；失敗時是 null
  intent: ReplyIntent | null
  // 通過檢查的 AI 回覆（tourIds、faqId）；失敗時是 null。Worker 存「最近看過的團」、eval 判分用
  reply: AssistantReply | null
  // 沒通過的原因（記 log 用）；成功時沒有這個欄位
  failure?: AnswerFailure
  messageDropped: boolean
  // 要轉真人時的原因：只有「回覆通過檢查、intent 是 handoff、AI 真的呼叫了 request_human」才有值。
  // Worker 看到有值才改 line_users（PR ④），其他情況都是 null
  handoffReason: string | null
  usage: TokenUsage
  // AI 一開始沒查就要回答，被程式要求先查。eval 用來統計多常發生
  remindedToSearch: boolean
}

type LoopResult =
  | { ok: true; rawReply: unknown; usage: TokenUsage; remindedToSearch: boolean }
  | {
      ok: false
      failure: 'too_many_tool_rounds' | 'model_stopped' | 'search_not_called'
      usage: TokenUsage
      remindedToSearch: boolean
    }

// Claude API 本身出錯（網路、逾時、額度）會直接丟出，由 Worker 回「系統忙碌中」
// AI 的行為不如預期（工具用太多輪、格式錯、編 ID）則回「建議由專人確認」
export async function answerMessage(input: AnswerInput): Promise<Answer> {
  const { session } = input
  const loop = await runToolLoop(input)
  const common = {
    handoffReason: null,
    usage: loop.usage,
    remindedToSearch: loop.remindedToSearch,
  }

  if (!loop.ok) return fallback(loop.failure, common)

  const { tours, details } = session.toolResults
  // AI 看到、回傳的是短編號（FAQ 是 F1…、行程是 T1…），檢查也用短編號
  const faqIdByCode = buildFaqIdByCode(input.faqs)
  const { codeFor, idFor } = session.tourCodes
  const checked = checkAssistantReply(loop.rawReply, {
    toolTourIds: new Set([...tours, ...details].map((tour) => codeFor(tour.id))),
    detailTourIds: new Set(details.map((detail) => codeFor(detail.id))),
    faqIds: new Set(faqIdByCode.keys()),
  })
  if (!checked.ok) return fallback(checked.failure, common)

  const handoffReason = session.handoffReason()
  const isHandoff = checked.reply.intent === 'handoff'
  if (isHandoff && handoffReason === null) return fallback('handoff_not_requested', common)

  // 顯示用的回覆：查過細節的單一團改用細節卡。intent、reply 都回傳這個，Worker 和 eval 看到的就是旅客實際看到的
  // 短編號換回資料庫 id，之後 renderReply、Worker、eval 都只看真正的 id
  const reply = preferDetailWhenLookedUp(
    withRealTourIds(withRealFaqId(checked.reply, faqIdByCode), idFor),
    new Set(details.map((detail) => detail.id)),
  )
  const rendered = renderReply({
    reply,
    toolResults: session.toolResults,
    faqs: input.faqs,
    recentTours: input.recentTours,
    isBusinessHours: input.isBusinessHours,
  })
  return {
    ...common,
    handoffReason: isHandoff ? handoffReason : null,
    text: rendered.text,
    intent: reply.intent,
    // tourIds 換成實際顯示的那幾團（AI 給 7 團只顯示 5 團時，後 2 團不算有介紹）
    reply: { ...reply, tourIds: rendered.shownTourIds },
    messageDropped: rendered.messageDropped,
  }
}

function withRealFaqId(
  reply: AssistantReply,
  faqIdByCode: ReadonlyMap<string, string>,
): AssistantReply {
  if (reply.faqId === undefined) return reply
  return { ...reply, faqId: faqIdByCode.get(reply.faqId) ?? reply.faqId }
}

// 檢查過的編號一定對得到 id；?? 只是讓型別成立
function withRealTourIds(reply: AssistantReply, idFor: TourCodes['idFor']): AssistantReply {
  return { ...reply, tourIds: reply.tourIds.map((tourCode) => idFor(tourCode) ?? tourCode) }
}

function fallback(
  failure: AnswerFailure,
  common: Pick<Answer, 'handoffReason' | 'usage' | 'remindedToSearch'>,
): Answer {
  return {
    ...common,
    text: FALLBACK_TEXT,
    intent: null,
    reply: null,
    failure,
    messageDropped: false,
  }
}

async function runToolLoop(input: AnswerInput): Promise<LoopResult> {
  const { createMessage, session, maxToolRounds } = input
  const system = buildSystemPrompt({
    ...input,
    // 「最近看過的團」也用短編號，AI 才能直接拿去查細節
    recentTours: input.recentTours.map(({ id, name }) => ({
      id: session.tourCodes.codeFor(id),
      name,
    })),
  })
  const messages: Anthropic.MessageParam[] = [
    ...input.history,
    { role: 'user', content: input.userText },
  ]
  const usage: TokenUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 }
  let remindedToSearch = false

  // 最多執行 maxToolRounds 輪工具（要求 AI 先查也算一輪），所以最多呼叫 Claude maxToolRounds + 1 次
  for (let toolRound = 0; toolRound <= maxToolRounds; toolRound++) {
    const response = await createMessage(
      {
        model: input.model,
        max_tokens: MAX_OUTPUT_TOKENS,
        system,
        tools: toolDefinitions,
        // 傳複本：之後 push 不會改到已經送出的這次請求
        messages: [...messages],
        output_config: { format: REPLY_FORMAT },
      },
      { signal: input.signal },
    )
    usage.inputTokens += response.usage.input_tokens
    usage.outputTokens += response.usage.output_tokens
    usage.cacheReadTokens += response.usage.cache_read_input_tokens ?? 0

    if (response.stop_reason === 'tool_use') {
      if (toolRound === maxToolRounds) {
        return { ok: false, failure: 'too_many_tool_rounds', usage, remindedToSearch }
      }
      // 整個 content 原樣放回去（含思考區塊），Claude 才接得上自己剛剛的請求
      messages.push({ role: 'assistant', content: response.content })
      messages.push({ role: 'user', content: await runRequestedTools(response, session) })
      continue
    }

    // refusal（安全拒答）、max_tokens（被截斷）等：沒有完整回覆
    if (response.stop_reason !== 'end_turn') {
      return { ok: false, failure: 'model_stopped', usage, remindedToSearch }
    }

    const replyText = response.content
      .filter((block): block is Anthropic.TextBlock => block.type === 'text')
      .map((block) => block.text)
      .join('')
    const rawReply = parseJson(replyText)

    // LINE 實測：AI 沒查就說沒有東京團。有沒有查過由程式判斷，不靠提示詞
    if (saysSearchedWithoutSearching(rawReply, session)) {
      if (remindedToSearch || toolRound === maxToolRounds) {
        return { ok: false, failure: 'search_not_called', usage, remindedToSearch }
      }
      remindedToSearch = true
      messages.push({ role: 'assistant', content: response.content })
      messages.push({ role: 'user', content: SEARCH_REMINDER })
      continue
    }

    return { ok: true, rawReply, usage, remindedToSearch }
  }

  // 迴圈一定會在上面 return；這行讓 TypeScript 知道函式不會沒有回傳值
  return { ok: false, failure: 'too_many_tool_rounds', usage, remindedToSearch }
}

// 回覆說是搜尋結果，這一輪卻沒有查過任何行程（查過細節也算有依據）
function saysSearchedWithoutSearching(rawReply: unknown, session: ToolSession): boolean {
  const parsed = assistantReplySchema.safeParse(rawReply)
  if (!parsed.success || parsed.data.intent !== 'search_tours') return false
  return !session.hasSearchedTours() && session.toolResults.details.length === 0
}

// 一次回應可能要好幾個工具；每個都執行，結果用 tool_use_id 對回去
async function runRequestedTools(
  response: ModelResponse,
  session: ToolSession,
): Promise<Anthropic.ToolResultBlockParam[]> {
  const toolUses = response.content.filter(
    (block): block is Anthropic.ToolUseBlock => block.type === 'tool_use',
  )
  const results: Anthropic.ToolResultBlockParam[] = []
  for (const toolUse of toolUses) {
    const outcome = await session.runTool(toolUse.name, toolUse.input)
    results.push({
      type: 'tool_result',
      tool_use_id: toolUse.id,
      content: outcome.content,
      is_error: outcome.isError,
    })
  }
  return results
}

// 不是 JSON 就回 undefined，交給 checkAssistantReply 判成 invalid_format
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
