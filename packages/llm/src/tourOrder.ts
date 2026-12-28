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

// AI 的 message 提到的團，先後要跟清單一樣。提示詞寫了不要列團名、排序也統一了，
// 考 30 次仍有 4 次自己調換（清單是郵輪、九州，開頭寫「九州、沖繩郵輪」），所以由程式檢查。
// 用資料庫的地方名稱比對，AI 寫資料庫沒有的說法（例：把北海道寫成「道東」）會漏掉
export function messageFollowsTourOrder(
  message: string,
  shownTours: readonly TourSummary[],
): boolean {
  const mentionedPositions = findMentionedTourPositions(message, shownTours)
  return mentionedPositions.every(
    (position, index) => index === 0 || position > (mentionedPositions[index - 1] ?? -1),
  )
}

// message 由前往後讀，依序提到清單的第幾團（同一團只算第一次提到的位置）
function findMentionedTourPositions(message: string, shownTours: readonly TourSummary[]): number[] {
  const positionsByPlace = new Map<string, Set<number>>()
  shownTours.forEach((tour, position) => {
    for (const place of [tour.area, tour.country, tour.region, ...tour.destinations]) {
      if (place.length === 0) continue
      positionsByPlace.set(place, (positionsByPlace.get(place) ?? new Set()).add(position))
    }
  })
  // 長的先比對，而且比對到的字不重複使用：「東京都有團」的「京都」才不會被當成京都團
  const places = [...positionsByPlace.keys()].sort((a, b) => b.length - a.length)

  const mentioned = new Set<number>()
  let index = 0
  while (index < message.length) {
    const place = places.find((candidate) => message.startsWith(candidate, index))
    if (!place) {
      index += 1
      continue
    }
    const [position, ...otherPositions] = positionsByPlace.get(place) ?? []
    // 好幾團共用的地方（例：日本）分不出是哪一團，略過
    if (position !== undefined && otherPositions.length === 0) mentioned.add(position)
    index += place.length
  }
  return [...mentioned]
}
