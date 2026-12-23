import type Anthropic from '@anthropic-ai/sdk'
import { TOUR_TITLE_PATTERN, type RecentTour } from './renderReply.js'
import { resolvePeriodYear, searchToursInputSchema, type SearchToursInput } from './tools.js'

// 對話記憶：把資料庫讀出來的對話、搜尋紀錄，整理成 AI 看得懂的內容（規格「對話記憶」）
// 全是純函式。價格、日期、名額一律不放進記憶：它們會變，AI 每次都要重新查

// 之前的一則對話（遮罩版）。跟 core 的 RecentMessage 同形狀
export type PastMessage = { role: 'user' | 'bot'; text: string; intent: string | null }

export type PastSearch = {
  // 搜尋那天的台北日期（YYYY-MM-DD）
  searchedOn: string
  // 資料庫讀出來的 jsonb，用之前再驗證一次
  filter: unknown
}

// 旅客問了但沒有成功回答（忙碌、逾時、沒送達）
export const UNANSWERED_PLACEHOLDER = '（這則訊息沒有回覆成功）'
const NO_TOURS_SHOWN = '（沒有找到符合的行程）'
const TOURS_SHOWN_HEADING = '（已顯示這些行程）'

/**
 * 之前的對話 → Claude 的 messages。
 * 保證從旅客開始、一問一答交錯、最後一則是 Bot，後面可以直接接旅客現在這則訊息。
 */
export function buildHistory(pastMessages: readonly PastMessage[]): Anthropic.MessageParam[] {
  const history: Anthropic.MessageParam[] = []
  const isWaitingForReply = () => history.at(-1)?.role === 'user'
  const addPlaceholderIfUnanswered = () => {
    if (isWaitingForReply()) history.push({ role: 'assistant', content: UNANSWERED_PLACEHOLDER })
  }

  for (const pastMessage of pastMessages) {
    if (pastMessage.role === 'user') {
      addPlaceholderIfUnanswered()
      history.push({ role: 'user', content: pastMessage.text })
    } else if (isWaitingForReply()) {
      // 前面沒有旅客訊息的 Bot 回覆不放（它回答的問題已經超出 20 則或 7 天）
      history.push({ role: 'assistant', content: summarizeBotReply(pastMessage) })
    }
  }
  addPlaceholderIfUnanswered()
  return history
}

// 介紹行程的回覆含價格、日期、名額，只挑出「團名（N 天）」那幾行並加上編號，
// 旅客說「第二團」時 AI 才對得到。用「只留團名」而不是「刪掉價格」：以後卡片多了別的欄位也不會漏出去
function summarizeBotReply({ text, intent }: PastMessage): string {
  if (intent !== 'search_tours' && intent !== 'tour_detail') return text

  const tourTitles = text.split('\n').flatMap((line) => TOUR_TITLE_PATTERN.exec(line)?.[1] ?? [])
  if (tourTitles.length === 0) return NO_TOURS_SHOWN
  return [
    TOURS_SHOWN_HEADING,
    ...tourTitles.map((tourTitle, index) => `${index + 1}. ${tourTitle}`),
  ].join('\n')
}

// 每個搜尋條件怎麼寫成文字；沒填的回 undefined。
// Record 要求每個條件都要有：search_tours 新增條件卻忘了寫，TypeScript 會報錯
const DESCRIBE_CONDITION: Record<
  keyof SearchToursInput,
  (filter: SearchToursInput, searchedOn: string) => string | undefined
> = {
  area: ({ area }) => area,
  country: ({ country }) => country,
  region: ({ region }) => region,
  type: ({ type }) => type,
  // 「明年」要用搜尋那天算：12/30 說的明年，到了 1/5 已經是今年
  period: ({ period }, searchedOn) =>
    period === undefined ? undefined : `${resolvePeriodYear(period, searchedOn)} 年`,
  month: ({ month }) => (month === undefined ? undefined : `${month} 月`),
  maxPrice: ({ maxPrice }) => (maxPrice === undefined ? undefined : `${maxPrice / 10000} 萬以內`),
  days: ({ days }) => (days === undefined ? undefined : `${days} 天`),
  tags: ({ tags }) => tags?.join('、'),
  // false 等於沒填，不能寫成「不要優惠」
  promoOnly: ({ promoOnly }) => (promoOnly ? '優惠行程' : undefined),
}

/** 例：'12/03 歐洲｜12 月｜10 萬以內'。沒有任何條件，或資料格式不對時回 null */
export function describeSearch({ searchedOn, filter }: PastSearch): string | null {
  const parsed = searchToursInputSchema.safeParse(filter)
  if (!parsed.success) return null

  const conditions = Object.values(DESCRIBE_CONDITION)
    .map((describeCondition) => describeCondition(parsed.data, searchedOn))
    .filter((condition) => condition !== undefined && condition !== '')
  if (conditions.length === 0) return null

  const monthAndDay = searchedOn.slice(5).replace('-', '/')
  // 地區等文字來自旅客說的話，換行一律變空白，不能在系統提示裡另起一段
  return `${monthAndDay} ${conditions.join('｜')}`.replace(/\s+/g, ' ')
}

export type MemoryInput = {
  recentTours: readonly RecentTour[]
  recentSearches: readonly PastSearch[]
}

/** 放進 System Prompt 的記憶區塊；沒有任何記憶時回空字串 */
export function describeMemory({ recentTours, recentSearches }: MemoryInput): string {
  const searchLines = recentSearches.flatMap((search) => describeSearch(search) ?? [])
  const sections: string[] = []
  if (recentTours.length > 0) {
    const tourLines = recentTours.map((tour) => `- ${tour.name}｜id: ${tour.id}`)
    sections.push(['## 最近看過的團（新的在前）', ...tourLines].join('\n'))
  }
  if (searchLines.length > 0) {
    sections.push(
      ['## 最近搜尋（新的在前）', ...searchLines.map((searchLine) => `- ${searchLine}`)].join('\n'),
    )
  }
  return sections.join('\n\n')
}
