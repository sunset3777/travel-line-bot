import type { RecentTour } from '../db/schema.js'
import { subtractDays } from './timeWindow.js'

const MAX_RECENT_TOURS = 5
const RECENT_TOUR_DAYS = 30

/** 只留 30 天內看過的團（舊紀錄不刪，讀取時過濾） */
export function keepUnexpiredTours(recentTours: readonly RecentTour[], now: Date): RecentTour[] {
  const oldestAllowed = subtractDays(now, RECENT_TOUR_DAYS)
  return recentTours.filter((tour) => new Date(tour.viewedAt) >= oldestAllowed)
}

/**
 * 把這次顯示的團放到最前面，最多留 5 團。
 * 同一團再次出現時只留最新那筆，旅客回覆「第 2 個」時清單才不會有重複的團。
 */
export function mergeRecentTours(
  savedTours: readonly RecentTour[],
  shownTours: readonly { tourId: string; name: string }[],
  now: Date,
): RecentTour[] {
  const viewedAt = now.toISOString()
  const shownTourIds = new Set(shownTours.map((tour) => tour.tourId))
  const olderTours = keepUnexpiredTours(savedTours, now).filter(
    (tour) => !shownTourIds.has(tour.tourId),
  )
  return [
    ...shownTours.map(({ tourId, name }) => ({ tourId, name, viewedAt })),
    ...olderTours,
  ].slice(0, MAX_RECENT_TOURS)
}
