import type { TourSummary } from '@travel/core'

// 行程的顯示順序只在這裡決定：給 AI 的查詢結果（tools.ts）和旅客看到的清單（renderReply.ts）都用它。
// 以前 AI 拿到的是資料庫順序（熱門優先），清單另外依出發日重排，
// 實測 AI 開頭寫「依序是北海道、東京…」，下面的清單卻是東京、大阪…

// 依最近一梯出發日由近到遠（旅客通常想先看最快出發的團）。sort 是穩定排序：同一天出發維持原本的順序
export function sortByNextDeparture(tours: readonly TourSummary[]): TourSummary[] {
  return [...tours].sort((a, b) =>
    a.nextDeparture.departDate.localeCompare(b.nextDeparture.departDate),
  )
}
