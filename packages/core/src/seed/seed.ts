import type { Database } from '../db/client.js'
import { faqs, itineraryDays, tourDepartures, tours } from '../db/schema.js'
import { addDays } from '../dates.js'
import { seedFaqs } from './data/faqs.js'
import { seedTours } from './data/tours.js'
import { seedFaqSchema, seedTourSchema, type SeedFaq, type SeedTour } from './types.js'

type TourRow = typeof tours.$inferInsert
type DepartureRow = Omit<typeof tourDepartures.$inferInsert, 'tourId'>
type DayRow = Omit<typeof itineraryDays.$inferInsert, 'tourId'>

// 把範例資料轉成要寫入的資料列（純函式，方便測試）。梯次日期以 today 往後推
export function buildSeedRows(
  today: string,
  tourData: SeedTour[] = seedTours,
  faqData: SeedFaq[] = seedFaqs,
) {
  const now = new Date()
  const builtTours = tourData.map((input) => {
    const t = seedTourSchema.parse(input)
    const tour: TourRow = {
      slug: t.slug,
      name: t.name,
      area: t.area,
      country: t.country,
      region: t.region,
      destinations: t.destinations,
      days: t.days,
      type: t.type,
      tags: t.tags,
      summary: t.summary,
      description: t.description,
      officialUrl: t.officialUrl,
      isHot: t.isHot,
      isPromo: t.isPromo,
      isSample: true,
      status: t.status,
      publishedAt: t.status === 'published' ? now : null,
    }
    const departures: DepartureRow[] = t.departures.map((d) => {
      const departDate = addDays(today, d.departInDays)
      return {
        departDate,
        returnDate: addDays(departDate, t.days - 1),
        price: d.price,
        totalSeats: d.totalSeats,
        seatsLeft: d.seatsLeft,
        status: d.status,
      }
    })
    const itinerary: DayRow[] = t.itinerary.map((day, i) => ({ day: i + 1, ...day }))
    return { slug: t.slug, tour, departures, itinerary }
  })

  const builtFaqs = faqData.map((input, i) => ({
    ...seedFaqSchema.parse(input),
    sortOrder: i + 1,
    isSample: true,
  }))

  return { tours: builtTours, faqs: builtFaqs }
}

// 清空行程相關資料表後重新寫入範例資料，可重複執行
export async function seedDatabase(db: Database, today: string) {
  const rows = buildSeedRows(today)

  await db.transaction(async (tx) => {
    // 梯次與每日行程會隨 tours 一起刪除（onDelete: cascade）
    await tx.delete(tours)
    await tx.delete(faqs)

    for (const { tour, departures, itinerary } of rows.tours) {
      const [inserted] = await tx.insert(tours).values(tour).returning({ id: tours.id })
      if (!inserted) throw new Error(`新增行程失敗：${tour.slug}`)
      if (departures.length) {
        await tx
          .insert(tourDepartures)
          .values(departures.map((d) => ({ ...d, tourId: inserted.id })))
      }
      if (itinerary.length) {
        await tx.insert(itineraryDays).values(itinerary.map((d) => ({ ...d, tourId: inserted.id })))
      }
    }
    await tx.insert(faqs).values(rows.faqs)
  })

  return { tours: rows.tours.length, faqs: rows.faqs.length }
}
