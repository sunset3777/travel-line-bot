import { describe, expect, it } from 'vitest'
import { summarizeTours, type BookableRow } from './summarize.js'

const baseTour = {
  slug: 'a',
  name: '甲',
  area: '東北亞',
  country: '日本',
  region: '北海道',
  destinations: ['札幌'],
  days: 5,
  type: '團體',
  tags: [],
  summary: '',
  coverImageUrl: null,
  isHot: false,
  isPromo: false,
  isSample: true,
}

function row(
  tour: Partial<BookableRow['tour']> & { id: string },
  departure: Partial<BookableRow['departure']> & { id: string },
): BookableRow {
  return {
    tour: { ...baseTour, ...tour },
    departure: { departDate: '2026-12-01', price: 30000, seatsLeft: 5, ...departure },
  }
}

describe('summarizeTours', () => {
  it('同一團多個梯次合併成一筆，取最低價與最早出發（最早一梯帶自己的價格）', () => {
    const result = summarizeTours(
      [
        row({ id: 't1' }, { id: 'd1', departDate: '2026-12-20', price: 28000, seatsLeft: 3 }),
        row({ id: 't1' }, { id: 'd2', departDate: '2026-12-05', price: 32000, seatsLeft: 8 }),
      ],
      10,
    )
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      id: 't1',
      priceFrom: 28000,
      nextDeparture: { id: 'd2', departDate: '2026-12-05', price: 32000, seatsLeft: 8 },
    })
  })

  it('熱門優先，其次出發日早，再依名稱', () => {
    const result = summarizeTours(
      [
        row({ id: 'late', name: '乙' }, { id: 'd1', departDate: '2026-12-30' }),
        row({ id: 'early', name: '丙' }, { id: 'd2', departDate: '2026-12-02' }),
        row({ id: 'hot', name: '丁', isHot: true }, { id: 'd3', departDate: '2027-01-15' }),
        row({ id: 'sameDayA', name: 'A' }, { id: 'd4', departDate: '2026-12-10' }),
        row({ id: 'sameDayB', name: 'B' }, { id: 'd5', departDate: '2026-12-10' }),
      ],
      10,
    )
    expect(result.map((t) => t.id)).toEqual(['hot', 'early', 'sameDayA', 'sameDayB', 'late'])
  })

  it('依 limit 截斷', () => {
    const rows = ['a', 'b', 'c'].map((id) => row({ id }, { id: `d-${id}` }))
    expect(summarizeTours(rows, 2)).toHaveLength(2)
  })

  it('沒有資料回空陣列', () => {
    expect(summarizeTours([], 10)).toEqual([])
  })
})
