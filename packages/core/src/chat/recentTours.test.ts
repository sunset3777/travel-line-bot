import { describe, expect, it } from 'vitest'
import { keepUnexpiredTours, mergeRecentTours } from './recentTours.js'

const NOW = new Date('2026-12-22T04:00:00.000Z')

function viewedTour(tourId: string, viewedAt = '2026-12-21T04:00:00.000Z') {
  return { tourId, name: `行程 ${tourId}`, viewedAt }
}

describe('mergeRecentTours', () => {
  it('這次顯示的團排最前面，時間是現在', () => {
    const merged = mergeRecentTours([viewedTour('old')], [{ tourId: 'new', name: '新的團' }], NOW)
    expect(merged).toEqual([
      { tourId: 'new', name: '新的團', viewedAt: NOW.toISOString() },
      viewedTour('old'),
    ])
  })

  it('同一團再看一次只留一筆，移到最前面', () => {
    const merged = mergeRecentTours(
      [viewedTour('a'), viewedTour('b')],
      [{ tourId: 'b', name: '行程 b' }],
      NOW,
    )
    expect(merged.map((tour) => tour.tourId)).toEqual(['b', 'a'])
    expect(merged[0]?.viewedAt).toBe(NOW.toISOString())
  })

  it('這次顯示的清單本身有重複：只留一筆，不佔名額', () => {
    const merged = mergeRecentTours(
      [viewedTour('b')],
      [
        { tourId: 'a', name: '行程 a' },
        { tourId: 'a', name: '行程 a' },
      ],
      NOW,
    )
    expect(merged.map((tour) => tour.tourId)).toEqual(['a', 'b'])
  })

  it('最多留 5 團，擠掉最舊的', () => {
    const saved = ['a', 'b', 'c', 'd', 'e'].map((tourId) => viewedTour(tourId))
    const merged = mergeRecentTours(saved, [{ tourId: 'new', name: '新的團' }], NOW)
    expect(merged.map((tour) => tour.tourId)).toEqual(['new', 'a', 'b', 'c', 'd'])
  })
})

describe('keepUnexpiredTours', () => {
  it('剛好 30 天還留著，超過 30 天就不算', () => {
    const exactly30Days = viewedTour('edge', '2026-11-22T04:00:00.000Z')
    const over30Days = viewedTour('expired', '2026-11-22T03:59:59.999Z')
    expect(keepUnexpiredTours([exactly30Days, over30Days], NOW)).toEqual([exactly30Days])
  })
})
