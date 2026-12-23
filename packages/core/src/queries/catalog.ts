import { and, arrayContains, asc, eq, gt, gte, lt, lte, or, sql, type SQL } from 'drizzle-orm'
import type { Database } from '../db/client.js'
import { faqs, itineraryDays, tourDepartures, tours } from '../db/schema.js'
import { monthRange, todayInTaipei } from '../dates.js'
import { dateSchema, parseTourFilter, tourIdSchema, type TourFilterInput } from './filters.js'
import { summarizeTours } from './summarize.js'
import type { Departure, Faq, TourDetail, TourSummary } from './types.js'

type CatalogOptions = {
  // 「今天」（YYYY-MM-DD，台北時間）。測試時可以固定
  today?: () => string
}

const summaryColumns = {
  id: tours.id,
  slug: tours.slug,
  name: tours.name,
  area: tours.area,
  country: tours.country,
  region: tours.region,
  days: tours.days,
  type: tours.type,
  tags: tours.tags,
  summary: tours.summary,
  coverImageUrl: tours.coverImageUrl,
  isHot: tours.isHot,
  isPromo: tours.isPromo,
  isSample: tours.isSample,
}

const departureColumns = {
  id: tourDepartures.id,
  departDate: tourDepartures.departDate,
  returnDate: tourDepartures.returnDate,
  price: tourDepartures.price,
  totalSeats: tourDepartures.totalSeats,
  seatsLeft: tourDepartures.seatsLeft,
}

// 可報名梯次：開放中、還有名額、出發日在今天之後（當天出發的不算）
function bookable(after: string): SQL {
  return and(
    eq(tourDepartures.status, 'open'),
    gt(tourDepartures.seatsLeft, 0),
    gt(tourDepartures.departDate, after),
  )!
}

// 行程名稱或簡介裡有這個地名。用 position 不用 like：地名來自旅客的話，裡面的 % 和 _ 不能變成萬用字元
function placeIsMentioned(place: string): SQL {
  return sql`(position(${place}::text in ${tours.name}) > 0 or position(${place}::text in ${tours.summary}) > 0)`
}

const isPublished = eq(tours.status, 'published')

// 唯讀查詢函式。Bot、Worker、AI 工具都只透過這裡讀行程資料
export function createCatalog(db: Database, options: CatalogOptions = {}) {
  const today = options.today ?? (() => todayInTaipei())

  async function searchTours(input: TourFilterInput): Promise<TourSummary[]> {
    const filter = parseTourFilter(input)
    const conditions: SQL[] = [isPublished, bookable(today())]
    const matchesPlace = (
      column: typeof tours.country | typeof tours.region,
      place: string,
    ): SQL =>
      filter.matchPlaceInText ? or(eq(column, place), placeIsMentioned(place))! : eq(column, place)

    if (filter.area) conditions.push(eq(tours.area, filter.area))
    if (filter.country) conditions.push(matchesPlace(tours.country, filter.country))
    if (filter.region) conditions.push(matchesPlace(tours.region, filter.region))
    if (filter.type) conditions.push(eq(tours.type, filter.type))
    if (filter.days) conditions.push(eq(tours.days, filter.days))
    if (filter.tags?.length) conditions.push(arrayContains(tours.tags, filter.tags))
    if (filter.promoOnly) conditions.push(eq(tours.isPromo, true))
    if (filter.maxPrice) conditions.push(lte(tourDepartures.price, filter.maxPrice))
    if (filter.month) {
      const { start, end } = monthRange(filter.month)
      conditions.push(gte(tourDepartures.departDate, start), lt(tourDepartures.departDate, end))
    }
    if (filter.year) {
      // [當年 1/1, 隔年 1/1)：跟月份一樣用「含起點、不含終點」，priceFrom、nextDeparture 只算這一年的梯次
      conditions.push(
        gte(tourDepartures.departDate, `${filter.year}-01-01`),
        lt(tourDepartures.departDate, `${filter.year + 1}-01-01`),
      )
    }

    const rows = await db
      .select({
        tour: summaryColumns,
        departure: {
          id: tourDepartures.id,
          departDate: tourDepartures.departDate,
          price: tourDepartures.price,
          seatsLeft: tourDepartures.seatsLeft,
        },
      })
      .from(tourDepartures)
      .innerJoin(tours, eq(tourDepartures.tourId, tours.id))
      .where(and(...conditions))

    return summarizeTours(rows, filter.limit)
  }

  async function getTourDetail(idOrSlug: string): Promise<TourDetail | null> {
    const key = idOrSlug.trim()
    const byKey = tourIdSchema.safeParse(key).success
      ? or(eq(tours.id, key), eq(tours.slug, key))
      : eq(tours.slug, key)

    const [tour] = await db
      .select({
        ...summaryColumns,
        description: tours.description,
        officialUrl: tours.officialUrl,
      })
      .from(tours)
      .where(and(isPublished, byKey))
      .limit(1)
    if (!tour) return null

    const [itinerary, departures] = await Promise.all([
      db
        .select({
          day: itineraryDays.day,
          title: itineraryDays.title,
          spots: itineraryDays.spots,
          meals: itineraryDays.meals,
          hotel: itineraryDays.hotel,
        })
        .from(itineraryDays)
        .where(eq(itineraryDays.tourId, tour.id))
        .orderBy(asc(itineraryDays.day)),
      listDepartures(tour.id, today()),
    ])

    return { ...tour, itinerary, departures }
  }

  // 列出某團「after 之後」的可報名梯次，依出發日由早到晚
  function listDepartures(tourId: string, after: string): Promise<Departure[]> {
    return db
      .select(departureColumns)
      .from(tourDepartures)
      .innerJoin(tours, eq(tourDepartures.tourId, tours.id))
      .where(and(eq(tourDepartures.tourId, tourId), isPublished, bookable(after)))
      .orderBy(asc(tourDepartures.departDate))
  }

  async function getDepartures(tourId: string, fromDate?: string): Promise<Departure[]> {
    const id = tourIdSchema.parse(tourId)
    const from = fromDate === undefined ? today() : dateSchema.parse(fromDate)
    // 出發日要晚於「今天」也晚於 fromDate，取較晚的那個
    return listDepartures(id, from > today() ? from : today())
  }

  // 列出 FAQ，可只看某個分類
  async function listFaqs(category?: string): Promise<Faq[]> {
    return db
      .select({
        id: faqs.id,
        category: faqs.category,
        question: faqs.question,
        answer: faqs.answer,
        isSample: faqs.isSample,
      })
      .from(faqs)
      .where(category ? eq(faqs.category, category.trim()) : undefined)
      .orderBy(asc(faqs.category), asc(faqs.sortOrder), asc(faqs.question))
  }

  return { searchTours, getTourDetail, getDepartures, listFaqs }
}

export type Catalog = ReturnType<typeof createCatalog>
