import { z } from 'zod'

// message 字數上限：一般旅遊常識可以寫長一點，其他意圖都要短
const GENERAL_TRAVEL_MESSAGE_MAX_LENGTH = 200
// 超過不算錯：renderReply 只丟掉 message、卡片照送（message 只是開頭說明，卡片才是重點）
export const MESSAGE_MAX_LENGTH = 100

// AI 最後回覆要填的「表」。價格、日期、名額沒有欄位：AI 只回意圖、說明文字、行程編號
export const assistantReplySchema = z.object({
  intent: z.enum([
    'search_tours', // 介紹行程
    'tour_detail', // 單一行程細節
    'faq', // FAQ
    'handoff', // 已呼叫 request_human
    'clarify', // 指代不明，請旅客選
    'general_travel', // 一般旅遊常識
    'off_topic', // 與旅行社無關
  ]),
  message: z.string().max(GENERAL_TRAVEL_MESSAGE_MAX_LENGTH),
  // 不設上限：結構化輸出不會強制陣列長度，AI 偶爾給超過 5 個。id 都要通過「這一輪查到的」檢查，
  // 多給沒有害處，由 renderReply 只顯示前 5 團（eval 發現：設上限會讓整則回覆作廢）
  tourIds: z.array(z.string()),
  faqId: z.string().optional(),
})

export type AssistantReply = z.infer<typeof assistantReplySchema>
export type ReplyIntent = AssistantReply['intent']

export type ReplyCheckContext = {
  // 這一輪工具查到的行程 ID（search_tours、get_tour_detail 的結果）
  toolTourIds: ReadonlySet<string>
  // 這一輪 get_tour_detail 真的查到細節的行程 ID（細節卡只能顯示這些團）
  detailTourIds: ReadonlySet<string>
  // System Prompt 裡給 AI 的 FAQ 編號
  faqIds: ReadonlySet<string>
}

export type ReplyCheckFailure =
  | 'invalid_format'
  | 'unknown_tour_id'
  | 'missing_tour_id'
  | 'missing_tour_detail'
  | 'missing_faq_id'
  | 'unknown_faq_id'

export type ReplyCheckResult =
  { ok: true; reply: AssistantReply } | { ok: false; failure: ReplyCheckFailure }

// zod 管「格式」，這裡再管「內容」：ID 是不是這一輪真的查到的、字數、必填欄位
export function checkAssistantReply(
  rawReply: unknown,
  context: ReplyCheckContext,
): ReplyCheckResult {
  const parsed = assistantReplySchema.safeParse(rawReply)
  if (!parsed.success) return { ok: false, failure: 'invalid_format' }
  const reply = parsed.data

  if (reply.tourIds.some((tourId) => !context.toolTourIds.has(tourId))) {
    return { ok: false, failure: 'unknown_tour_id' }
  }

  if (reply.intent === 'tour_detail' && reply.tourIds.length === 0) {
    return { ok: false, failure: 'missing_tour_id' }
  }

  // 細節卡要有細節資料才組得出來。沒查到就在這裡報失敗，不要等到組字時才默默變成備援文字
  // （Codex review：不然 eval 判不出來，Worker 的 log 也沒有失敗原因）
  if (
    reply.intent === 'tour_detail' &&
    !reply.tourIds.some((tourId) => context.detailTourIds.has(tourId))
  ) {
    return { ok: false, failure: 'missing_tour_detail' }
  }

  if (reply.intent === 'faq') {
    if (!reply.faqId) return { ok: false, failure: 'missing_faq_id' }
    if (!context.faqIds.has(reply.faqId)) return { ok: false, failure: 'unknown_faq_id' }
  }

  return { ok: true, reply }
}

// AI 回 search_tours 但只介紹 1 團、而且這一輪已經查過那團的細節 → 改用細節卡顯示。
// eval 發現：旅客問「有哪些出發日期」，AI 查了細節，intent 卻偶爾填 search_tours，
// 搜尋卡只顯示「最近一梯」，旅客看不到其他梯次。細節資料是工具從資料庫查回來的，改顯示細節不會有幻覺
export function preferDetailWhenLookedUp(
  reply: AssistantReply,
  lookedUpDetailIds: ReadonlySet<string>,
): AssistantReply {
  if (reply.intent !== 'search_tours' || reply.tourIds.length !== 1) return reply
  const [onlyTourId] = reply.tourIds
  if (onlyTourId === undefined || !lookedUpDetailIds.has(onlyTourId)) return reply
  return { ...reply, intent: 'tour_detail' }
}
