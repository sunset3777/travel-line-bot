import type { Faq, TourDetail, TourSummary } from '@travel/core'

// 測試用假資料。只寫測試在意的欄位，其他給固定值

export function makeTourSummary(overrides: Partial<TourSummary> & { id: string }): TourSummary {
  return {
    slug: overrides.id,
    name: '北歐極光',
    area: '歐洲',
    country: '芬蘭',
    region: '北歐',
    days: 10,
    type: '團體',
    tags: [],
    summary: '',
    coverImageUrl: null,
    isHot: false,
    isPromo: false,
    isSample: false,
    priceFrom: 159900,
    nextDeparture: { id: `${overrides.id}-d1`, departDate: '2027-01-18', seatsLeft: 6 },
    ...overrides,
  }
}

export function makeTourDetail(overrides: Partial<TourDetail> & { id: string }): TourDetail {
  return {
    slug: overrides.id,
    name: '北歐極光',
    area: '歐洲',
    country: '芬蘭',
    region: '北歐',
    days: 10,
    type: '團體',
    tags: [],
    summary: '',
    coverImageUrl: null,
    isHot: false,
    isPromo: false,
    isSample: false,
    description: '',
    officialUrl: null,
    itinerary: [],
    departures: [
      {
        id: `${overrides.id}-d1`,
        departDate: '2027-01-18',
        returnDate: '2027-01-27',
        price: 159900,
        totalSeats: 20,
        seatsLeft: 6,
      },
    ],
    ...overrides,
  }
}

export function makeFaq(overrides: Partial<Faq> & { id: string }): Faq {
  return {
    category: '報名',
    question: '怎麼報名？',
    answer: '請來電或到門市報名。',
    isSample: false,
    ...overrides,
  }
}
