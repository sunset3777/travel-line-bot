import type { TourSummary } from './types.js'

export type BookableRow = {
  tour: Omit<TourSummary, 'priceFrom' | 'nextDeparture'>
  departure: { id: string; departDate: string; price: number; seatsLeft: number }
}

// 練習 3：把「行程 × 可報名梯次」的列合併成每團一筆
// 輸入：每一列是「一團的某一個梯次」，同一團可能出現很多列
// 輸出規則（看 summarize.test.ts 的測試名稱）：
//   1. 同一團只留一筆；priceFrom = 這團所有列裡最低的 price
//   2. nextDeparture = 這團最早出發的那一列（id、departDate、price、seatsLeft）
//   3. 排序：isHot 為 true 的在前 → departDate 早的在前 → name 依中文排序（localeCompare(b, 'zh-Hant')）
//   4. 最多回傳 limit 筆
// 提示：用 Map<string, TourSummary> 以 tour.id 分組；日期是 'YYYY-MM-DD' 字串，可以直接用 < 比大小
export function summarizeTours(rows: BookableRow[], limit: number): TourSummary[] {
  // 步驟 1：白紙。鍵是行程 id，值是整理好的 TourSummary
  const summariesById = new Map<string, TourSummary>()

  // 步驟 2：一列一列看
  for (const row of rows) {
    const { tour, departure } = row

    // 帶這一梯自己的價格：卡片顯示最近一梯時，日期和價格要出自同一梯
    const nextDeparture = {
      id: departure.id,
      departDate: departure.departDate,
      price: departure.price,
      seatsLeft: departure.seatsLeft,
    }

    const existing = summariesById.get(tour.id)

    if (existing === undefined) {
      // 第一次看到這團：新增
      summariesById.set(tour.id, {
        ...tour,
        priceFrom: departure.price,
        nextDeparture,
      })
    } else {
      // 已經有這團了：價格和出發日「分開比、分開更新」
      if (departure.price < existing.priceFrom) {
        existing.priceFrom = departure.price
      }
      if (departure.departDate < existing.nextDeparture.departDate) {
        existing.nextDeparture = nextDeparture
      }
    }
  }

  // 步驟 3：取出紙上所有的值，變成陣列
  const summaries = Array.from(summariesById.values())
  return summaries
    .toSorted((tourA, tourB) => {
      // 先比 isHot
      if (tourA.isHot !== tourB.isHot) {
        return tourA.isHot ? -1 : 1
      }
      // 再比出發日
      if (tourA.nextDeparture.departDate !== tourB.nextDeparture.departDate) {
        return tourA.nextDeparture.departDate < tourB.nextDeparture.departDate ? -1 : 1
      }
      // 最後比名稱（中文）
      return tourA.name.localeCompare(tourB.name, 'zh-Hant')
    })
    .slice(0, limit)
}
