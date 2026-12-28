import type { Faq, TourDetail, TourSummary } from '@travel/core'
import { MESSAGE_MAX_LENGTH, type AssistantReply } from './assistantReply.js'
import { formatDate, formatPrice } from './format.js'
import {
  collectKnownNumbers,
  messageMentionsAnyPrice,
  messageMentionsToolPrice,
  messageNumbersAreKnown,
  messagePricesAreReal,
  type ToolResults,
} from './numberCheck.js'
import {
  CLARIFY_PROMPT,
  CLARIFY_WITHOUT_RECENT_TOURS,
  DISCLAIMER_GENERAL,
  DISCLAIMER_PRICE,
  FALLBACK_TEXT,
  HANDOFF_AFTER_HOURS,
  HANDOFF_IN_BUSINESS_HOURS,
  moreToursHint,
  NO_TOURS_FOUND,
  OFF_TOPIC_TEXT,
  SAMPLE_CONTENT_LABEL,
  SAMPLE_DATA_LABEL,
} from './replyTexts.js'
import { messageFollowsTourOrder, sortByNextDeparture } from './tourOrder.js'

const MAX_DEPARTURES_SHOWN = 5
const MAX_TOURS_SHOWN = 5
const MAX_RECENT_TOURS_SHOWN = 5

export type RecentTour = { id: string; name: string }

export type RenderInput = {
  // 已經通過 checkAssistantReply 的 AI 回覆
  reply: AssistantReply
  // 這一輪工具查到的資料：價格、日期、名額只從這裡拿
  toolResults: ToolResults
  faqs: Faq[]
  recentTours: RecentTour[]
  isBusinessHours: boolean
}

export type RenderedReply = {
  text: string
  // AI 的 message 沒通過檢查（字數、數字、金額、順序）被丟掉（記 log 用）
  messageDropped: boolean
  // 實際顯示給旅客的行程 id（最多 5 團）。Answer、Worker 的「最近看過的團」、eval 判分都用這份，
  // 不用 AI 給的完整 tourIds：排在第 6 個以後的團旅客看不到，不能算有介紹（Codex review）
  shownTourIds: string[]
}

// 純函式：只看參數、只回傳文字。不查資料庫、不讀現在時間，所以測試只要比對字串
export function renderReply(input: RenderInput): RenderedReply {
  const { reply } = input

  switch (reply.intent) {
    case 'search_tours':
      return renderTourList(input)
    case 'tour_detail':
      return renderTourDetail(input)
    case 'faq':
      return { text: renderFaq(reply.faqId, input.faqs), messageDropped: false, shownTourIds: [] }
    case 'handoff':
      return {
        text: input.isBusinessHours ? HANDOFF_IN_BUSINESS_HOURS : HANDOFF_AFTER_HOURS,
        messageDropped: false,
        shownTourIds: [],
      }
    case 'clarify':
      return { text: renderClarify(input.recentTours), messageDropped: false, shownTourIds: [] }
    case 'general_travel':
      return renderGeneralTravel(input)
    case 'off_topic':
      return { text: OFF_TOPIC_TEXT, messageDropped: false, shownTourIds: [] }
    default: {
      // 新增 intent 卻忘了寫 case 時，TypeScript 會在這裡報錯
      const unhandledIntent: never = reply.intent
      throw new Error(`沒有處理的 intent：${String(unhandledIntent)}`)
    }
  }
}

// AI 的 message 不超過字數、數字都查得到、金額都是真的價格才保留；不然整段丟掉，只送程式組的內容
// （eval 發現 AI 會在 message 裡把所有梯次寫一遍而超過字數，卡片本來就會列出，丟掉 message 即可）
function checkedMessage(input: RenderInput): { message: string; messageDropped: boolean } {
  const message = input.reply.message.trim()
  if (message.length > MESSAGE_MAX_LENGTH) return { message: '', messageDropped: true }
  const knownNumbers = collectKnownNumbers(input.toolResults)
  const isTrustworthy =
    messageNumbersAreKnown(message, knownNumbers) &&
    messagePricesAreReal(message, input.toolResults)
  if (isTrustworthy) return { message, messageDropped: false }
  return { message: '', messageDropped: true }
}

function joinParagraphs(paragraphs: string[]): string {
  return paragraphs.filter((paragraph) => paragraph.length > 0).join('\n\n')
}

// 依 AI 給的順序挑出行程。AI 可能把同一團寫兩次，重複的只留第一次，不然旅客會看到兩張一樣的團（Codex review）
function pickInReplyOrder<T extends { id: string }>(tourIds: string[], items: T[]): T[] {
  return [...new Set(tourIds)].flatMap((tourId) => items.filter((item) => item.id === tourId))
}

// 團名那一行的樣子，例：'北歐極光（10 天）（範例資料）'，第 1 組是 '北歐極光（10 天）'。
// 對話記憶用它從舊回覆挑出團名（chatMemory.ts），改 tourTitle 的格式要一起改
export const TOUR_TITLE_PATTERN = new RegExp(`^(.+（\\d+ 天）)(?:${SAMPLE_DATA_LABEL})?$`)

function tourTitle(tour: { name: string; days: number; isSample: boolean }): string {
  const sampleLabel = tour.isSample ? SAMPLE_DATA_LABEL : ''
  return `${tour.name}（${tour.days} 天）${sampleLabel}`
}

// 一行只寫同一梯的資料：日期、價格、名額都來自最近一梯。
// 原本寫「YYYY 年 M 月出發｜最低價 起」，最低價可能是別梯的，實測出現「12 月出發｜129,900 起」
// 但 12 月那梯其實是 139,900。其他梯次比較便宜時，另起一行寫最低價
function renderTourBlock(tour: TourSummary): string {
  const { departDate, price, seatsLeft } = tour.nextDeparture
  const lines = [
    tourTitle(tour),
    `最近一梯 ${formatDate(departDate)}｜${formatPrice(price)}｜剩 ${seatsLeft} 位`,
  ]
  if (tour.priceFrom < price) lines.push(`其他梯次最低 ${formatPrice(tour.priceFrom)}`)
  return lines.join('\n')
}

function renderTourList(input: RenderInput): RenderedReply {
  // 不照 AI 給的順序（實測會亂跳）。先排序再取前 5 團，超過 5 團時優先顯示最快出發的
  const tours = sortByNextDeparture(pickInReplyOrder(input.reply.tourIds, input.toolResults.tours))

  const checked = checkedMessage(input)
  // 開頭的順序跟清單不同時，旅客照開頭說「第二團」會對到別團：丟掉開頭，只送清單
  const isOrderDifferent = !messageFollowsTourOrder(checked.message, tours)
  const message = isOrderDifferent ? '' : checked.message
  const messageDropped = checked.messageDropped || isOrderDifferent

  if (tours.length === 0) {
    return { text: message || NO_TOURS_FOUND, messageDropped, shownTourIds: [] }
  }

  const shownTours = tours.slice(0, MAX_TOURS_SHOWN)
  const hiddenCount = tours.length - shownTours.length
  const text = joinParagraphs([
    message,
    ...shownTours.map(renderTourBlock),
    hiddenCount > 0 ? moreToursHint(hiddenCount) : '',
    DISCLAIMER_PRICE,
  ])
  return { text, messageDropped, shownTourIds: shownTours.map((tour) => tour.id) }
}

function renderDetailBlock(detail: TourDetail): string {
  const departureLines = detail.departures
    .slice(0, MAX_DEPARTURES_SHOWN)
    .map(
      (departure) =>
        `・${formatDate(departure.departDate)} 出發｜${formatPrice(departure.price)}｜剩 ${departure.seatsLeft} 位`,
    )

  const lines = [tourTitle(detail)]
  // 每日行程也由程式從資料庫印出：旅客問「行程內容」時 AI 不用自己抄（eval 發現 AI 抄行程會超過字數）
  if (detail.itinerary.length > 0) {
    lines.push(
      '每日行程：',
      ...detail.itinerary.map((itineraryDay) => `D${itineraryDay.day} ${itineraryDay.title}`),
    )
  }
  if (departureLines.length > 0) {
    lines.push('可報名梯次：', ...departureLines)
  } else {
    lines.push('目前沒有可報名的梯次。')
  }
  if (detail.officialUrl) lines.push(`官網：${detail.officialUrl}`)
  return lines.join('\n')
}

function renderTourDetail(input: RenderInput): RenderedReply {
  const { message, messageDropped } = checkedMessage(input)
  const [detail] = pickInReplyOrder(input.reply.tourIds, input.toolResults.details)

  if (!detail) return { text: FALLBACK_TEXT, messageDropped, shownTourIds: [] }

  const text = joinParagraphs([message, renderDetailBlock(detail), DISCLAIMER_PRICE])
  return { text, messageDropped, shownTourIds: [detail.id] }
}

function renderFaq(faqId: string | undefined, faqs: Faq[]): string {
  const faq = faqs.find((candidate) => candidate.id === faqId)
  if (!faq) return FALLBACK_TEXT
  const sampleLabel = faq.isSample ? `\n\n${SAMPLE_CONTENT_LABEL}` : ''
  return `${faq.answer}${sampleLabel}`
}

function renderClarify(recentTours: RecentTour[]): string {
  if (recentTours.length === 0) return CLARIFY_WITHOUT_RECENT_TOURS
  const options = recentTours
    .slice(0, MAX_RECENT_TOURS_SHOWN)
    .map((tour, index) => `${index + 1}. ${tour.name}`)
  return [CLARIFY_PROMPT, ...options].join('\n')
}

function renderGeneralTravel(input: RenderInput): RenderedReply {
  const message = input.reply.message.trim()
  if (
    message.length === 0 ||
    messageMentionsToolPrice(message, input.toolResults) ||
    messageMentionsAnyPrice(message)
  ) {
    return { text: FALLBACK_TEXT, messageDropped: message.length > 0, shownTourIds: [] }
  }
  return {
    text: joinParagraphs([message, DISCLAIMER_GENERAL]),
    messageDropped: false,
    shownTourIds: [],
  }
}
