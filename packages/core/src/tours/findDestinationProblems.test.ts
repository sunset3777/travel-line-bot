import { describe, expect, it } from 'vitest'
import { findDestinationProblems, type TourToCheck } from './findDestinationProblems.js'

const tokyoTour: TourToCheck = {
  name: '東京輕井澤三日',
  country: '日本',
  region: '關東',
  summary: '淺草自由逛。',
  description: '高雄直飛，最後一天自由活動。',
  destinations: ['東京', '輕井澤'],
  itinerary: [
    { title: '高雄 → 東京', spots: ['淺草寺'] },
    { title: '輕井澤', spots: ['舊銀座'] },
    { title: '東京 → 高雄（夜宿機上）', spots: ['成田機場'] },
  ],
}

describe('findDestinationProblems', () => {
  it('都對得上就沒有問題；回程的出發地不用填', () => {
    expect(findDestinationProblems(tokyoTour)).toEqual([])
  })

  it('整格沒填', () => {
    expect(findDestinationProblems({ ...tokyoTour, destinations: [] })).toContain(
      '沒有填會去的地方',
    )
  })

  it('漏填：每日行程標題裡的地點沒有填', () => {
    expect(findDestinationProblems({ ...tokyoTour, destinations: ['東京'] })).toEqual([
      '每日行程有「輕井澤」，但沒有填進會去的地方。不是地點就加進 titlesWithoutPlace',
    ])
  })

  it('標題不是地點時，列進 titlesWithoutPlace 就不再提醒', () => {
    const tour = {
      ...tokyoTour,
      itinerary: [...tokyoTour.itinerary, { title: '自由活動', spots: [] }],
    }
    expect(findDestinationProblems(tour)).toHaveLength(1)
    expect(findDestinationProblems({ ...tour, titlesWithoutPlace: ['自由活動'] })).toEqual([])
  })

  it('填錯：行程的文字裡完全沒有這個地點', () => {
    expect(
      findDestinationProblems({ ...tokyoTour, destinations: ['東京', '輕井澤', '大阪'] }),
    ).toEqual(['「大阪」沒有出現在這團的名稱、簡介、內文或每日行程，可能填錯'])
  })

  it('把出發地填進去', () => {
    expect(
      findDestinationProblems({ ...tokyoTour, destinations: ['東京', '輕井澤', '高雄'] }),
    ).toEqual(['「高雄」是第一天的出發地，不是會去的地方'])
  })

  it('第一天沒有箭頭（例：登船）時，整個標題都當出發地', () => {
    const cruise: TourToCheck = {
      ...tokyoTour,
      name: '基隆出發沖繩郵輪',
      region: '沖繩',
      destinations: ['那霸', '基隆'],
      itinerary: [
        { title: '基隆港登船', spots: [] },
        { title: '沖繩那霸', spots: [] },
      ],
    }
    expect(findDestinationProblems(cruise)).toEqual(['「基隆」是第一天的出發地，不是會去的地方'])
  })
})
