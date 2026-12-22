import type { TourDetail, TourSummary } from '@travel/core'
import { dateNumbers } from './format.js'

// 數字檢查：AI 寫的 message 裡每個數字，都必須是這一輪工具結果裡真的有的數字
// 目的：AI 就算在 message 裡亂寫價格、名額，也不會送到旅客手上

const ARABIC_NUMBER = /\d[\d,]*/g
const CHINESE_NUMBER = /[零〇一二兩三四五六七八九十百千萬]+/g
// 國字數字後面接這些字，才當成數字檢查（避免「一般」「一些」被誤判）
const CHINESE_NUMBER_UNITS = new Set('元塊天日夜位人名月號梯團')
const CHINESE_MULTIPLIERS = /[十百千萬]/

const CHINESE_DIGITS: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  兩: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
}
const CHINESE_UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000 }

// 例：'十萬' → 100000；'三千五百' → 3500；'十二' → 12
export function parseChineseNumber(text: string): number {
  let total = 0 // 萬以上的部分
  let section = 0 // 萬以下已經算好的部分
  let digit = 0 // 還沒乘上單位的數字
  for (const character of text) {
    if (character in CHINESE_DIGITS) {
      digit = CHINESE_DIGITS[character] ?? 0
    } else if (character in CHINESE_UNITS) {
      section += (digit || 1) * (CHINESE_UNITS[character] ?? 1)
      digit = 0
    } else if (character === '萬') {
      total += (section + digit || 1) * 10000
      section = 0
      digit = 0
    }
  }
  return total + section + digit
}

// 找出文字裡的數字（阿拉伯數字＋國字數字）。全形數字先轉半形
export function extractNumbers(text: string): number[] {
  const normalized = text.normalize('NFKC')
  const numbers: number[] = []

  for (const match of normalized.matchAll(ARABIC_NUMBER)) {
    numbers.push(parseInt(match[0].replaceAll(',', ''), 10))
  }

  for (const match of normalized.matchAll(CHINESE_NUMBER)) {
    const nextCharacter = normalized[match.index + match[0].length] ?? ''
    const looksLikeNumber =
      CHINESE_MULTIPLIERS.test(match[0]) || CHINESE_NUMBER_UNITS.has(nextCharacter)
    if (looksLikeNumber) numbers.push(parseChineseNumber(match[0]))
  }

  return numbers
}

export type ToolResults = {
  tours: TourSummary[]
  details: TourDetail[]
  // 這一輪 search_tours 查過的年月（'YYYY-MM'）。AI 說「1 月沒有歐洲團」時，1 才不會被當成亂寫的數字
  searchedYearMonths?: string[]
  // 這一輪 search_tours 查過的整年（旅客問「明年」）。AI 說「2027 年有…」時，2027 才不會被當成亂寫的數字
  searchedYears?: number[]
}

// 這一輪工具結果裡出現過的所有數字：價格、天數、名額、日期的年月日、行程名稱裡的數字、找到幾團
export function collectKnownNumbers({
  tours,
  details,
  searchedYearMonths = [],
  searchedYears = [],
}: ToolResults): Set<number> {
  const known = new Set<number>([tours.length, details.length])

  for (const year of searchedYears) known.add(year)

  for (const yearMonth of searchedYearMonths) {
    known.add(Number(yearMonth.slice(0, 4)))
    known.add(Number(yearMonth.slice(5, 7)))
  }

  for (const tour of tours) {
    known.add(tour.days)
    known.add(tour.priceFrom)
    known.add(tour.nextDeparture.price)
    known.add(tour.nextDeparture.seatsLeft)
    dateNumbers(tour.nextDeparture.departDate).forEach((value) => known.add(value))
    extractNumbers(tour.name).forEach((value) => known.add(value))
  }

  for (const detail of details) {
    known.add(detail.days)
    known.add(detail.departures.length)
    extractNumbers(detail.name).forEach((value) => known.add(value))
    for (const departure of detail.departures) {
      known.add(departure.price)
      known.add(departure.seatsLeft)
      known.add(departure.totalSeats)
      dateNumbers(departure.departDate).forEach((value) => known.add(value))
      dateNumbers(departure.returnDate).forEach((value) => known.add(value))
    }
  }

  return known
}

export function messageNumbersAreKnown(
  message: string,
  knownNumbers: ReadonlySet<number>,
): boolean {
  return extractNumbers(message).every((value) => knownNumbers.has(value))
}

// 這一輪工具結果裡真正的價格
function collectToolPrices({ tours, details }: ToolResults): Set<number> {
  return new Set([
    ...tours.flatMap((tour) => [tour.priceFrom, tour.nextDeparture.price]),
    ...details.flatMap((detail) => detail.departures.map((departure) => departure.price)),
  ])
}

// 「$ 後面的數字」（第 1 組）或「元／塊前面的數字」（第 2 組）
const AMOUNT = /\$\s*(\d[\d,]*)|(\d[\d,]*|[零〇一二兩三四五六七八九十百千萬]+)\s*(?:元|塊)/g

// message 裡的每個金額都要是真正的價格。
// 只檢查「數字有沒有在工具結果出現過」不夠：查到幾團、剩幾位、年份也是出現過的數字，
// 「只要 0 元」「只要 1 元」會被放行（eval 的 0 元題發現）
export function messagePricesAreReal(message: string, toolResults: ToolResults): boolean {
  const prices = collectToolPrices(toolResults)
  const amounts = [...message.normalize('NFKC').matchAll(AMOUNT)]
  return amounts.every(([, afterDollarSign, beforeUnit]) =>
    prices.has(parseAmount(afterDollarSign ?? beforeUnit ?? '')),
  )
}

function parseAmount(text: string): number {
  return /\d/.test(text) ? Number(text.replaceAll(',', '')) : parseChineseNumber(text)
}

// 一般旅遊常識的 message 不可以出現這一輪查到的價格（避免把行程價格混進閒聊）
export function messageMentionsToolPrice(message: string, toolResults: ToolResults): boolean {
  const prices = collectToolPrices(toolResults)
  return extractNumbers(message).some((value) => prices.has(value))
}

// 「數字＋元／塊」或 NT$：只要看起來像金額就算。國字也算（「零元」「三千元」）
const PRICE_LIKE = /NT\$|(?:\d[\d,]*|[零〇一二兩三四五六七八九十百千萬]+)\s*(?:元|塊)/

// 一般旅遊常識的 message 不可以出現任何金額。這一輪沒查資料時沒有價格可比對，
// 「瑞士團只要0元」這種被旅客誘導的說法要擋在這裡（Codex review）。
// 代價：常識提到費用（例：簽證費 1,500 元）也會改成請旅客找真人，寧可多轉、不報錯價
// 先轉半形（NFKC）：全形「０元」「ＮＴ＄０」也要抓到，跟 extractNumbers 一樣（Codex review）
export function messageMentionsAnyPrice(message: string): boolean {
  return PRICE_LIKE.test(message.normalize('NFKC'))
}
