// 用每日行程核對「會去的地方」有沒有漏填、填錯。
// 現在由測試檢查範例行程；之後後台儲存行程時用同一套規則（規格「會去的地方」）

export type TourToCheck = {
  name: string
  country: string
  region: string
  summary: string
  description: string
  destinations?: readonly string[]
  itinerary: readonly { title: string; spots: readonly string[] }[]
  // 人看過、確認不是地點的標題片段（例：「自由活動」「冰河列車」），不再提醒漏填
  titlesWithoutPlace?: readonly string[]
}

/** 回傳看得懂的問題說明；沒有問題回空陣列 */
export function findDestinationProblems(tour: TourToCheck): string[] {
  const { destinations = [], itinerary } = tour
  const titleParts = itinerary.map((day) => splitTitle(day.title))
  // 「高雄 → 東京」的「高雄」；沒有箭頭時（「基隆港登船」）整個標題都是出發地
  const departure = titleParts[0]?.[0] ?? ''

  const problems: string[] = []
  if (destinations.length === 0) problems.push('沒有填會去的地方')

  const tourText = [
    tour.name,
    tour.summary,
    tour.description,
    ...itinerary.flatMap((day) => [day.title, ...day.spots]),
  ].join('\n')
  for (const destination of destinations) {
    if (departure.includes(destination)) {
      problems.push(`「${destination}」是第一天的出發地，不是會去的地方`)
    } else if (!tourText.includes(destination)) {
      problems.push(`「${destination}」沒有出現在這團的名稱、簡介、內文或每日行程，可能填錯`)
    }
  }

  const knownPlaces = [tour.country, tour.region, ...destinations]
  const reviewedParts = new Set([departure, ...(tour.titlesWithoutPlace ?? [])])
  for (const titlePart of new Set(titleParts.flat())) {
    if (reviewedParts.has(titlePart)) continue
    if (knownPlaces.some((place) => titlePart.includes(place))) continue
    problems.push(
      `每日行程有「${titlePart}」，但沒有填進會去的地方。不是地點就加進 titlesWithoutPlace`,
    )
  }
  return problems
}

// 「慕尼黑 → 高雄（夜宿機上）」→ ['慕尼黑', '高雄']
function splitTitle(title: string): string[] {
  return title
    .replace(/（[^）]*）/g, '')
    .split('→')
    .map((part) => part.trim())
    .filter((part) => part !== '')
}
