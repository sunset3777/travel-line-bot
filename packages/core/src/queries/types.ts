// 查詢函式回傳給 Bot／AI 的資料形狀（不含資料庫內部欄位）

export type DepartureSummary = {
  id: string
  departDate: string
  // 這一梯自己的價格。卡片「最近一梯」那行要寫這個，不能拿 priceFrom（可能是別梯的最低價）
  price: number
  seatsLeft: number
}

export type TourSummary = {
  id: string
  slug: string
  name: string
  area: string
  country: string
  region: string
  // 會帶旅客去玩的地方（不含出發地）
  destinations: string[]
  days: number
  type: string
  tags: string[]
  summary: string
  coverImageUrl: string | null
  isHot: boolean
  isPromo: boolean
  isSample: boolean
  priceFrom: number
  nextDeparture: DepartureSummary
}

export type Departure = {
  id: string
  departDate: string
  returnDate: string
  price: number
  totalSeats: number
  seatsLeft: number
}

export type ItineraryDay = {
  day: number
  title: string
  spots: string[]
  meals: string
  hotel: string
}

export type TourDetail = Omit<TourSummary, 'priceFrom' | 'nextDeparture'> & {
  description: string
  officialUrl: string | null
  itinerary: ItineraryDay[]
  departures: Departure[]
}

export type Faq = {
  id: string
  category: string
  question: string
  answer: string
  isSample: boolean
}
