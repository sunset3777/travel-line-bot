import { sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { fileURLToPath } from 'node:url'
import { addDays } from '../dates.js'
import { createDatabase, type Database } from '../db/client.js'
import {
  chatLogs,
  faqs,
  itineraryDays,
  lineUsers,
  searchHistory,
  tourDepartures,
  tours,
} from '../db/schema.js'

const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url))

// 整合測試用的資料庫。本機沒設定 TEST_DATABASE_URL 時略過；CI 一定要有
export const testDatabaseUrl = process.env.TEST_DATABASE_URL

if (!testDatabaseUrl) {
  if (process.env.CI) {
    throw new Error('CI 環境必須設定 TEST_DATABASE_URL，整合測試不可略過')
  }
  console.warn('⚠ 未設定 TEST_DATABASE_URL，略過資料庫整合測試（先 pnpm db:up）')
}

export async function openTestDatabase(): Promise<{ db: Database; close: () => Promise<void> }> {
  const { db, close } = createDatabase(testDatabaseUrl!)
  await migrate(db, { migrationsFolder })
  return { db, close }
}

export async function resetTables(db: Database) {
  await db.execute(
    sql`truncate ${chatLogs}, ${searchHistory}, ${lineUsers}, ${faqs}, ${itineraryDays}, ${tourDepartures}, ${tours} restart identity cascade`,
  )
}

type TourInsert = typeof tours.$inferInsert
type DepartureInsert = Omit<typeof tourDepartures.$inferInsert, 'tourId'>

let counter = 0

// 建一筆測試行程，沒給的欄位用合理預設值
export async function insertTour(
  db: Database,
  overrides: Partial<TourInsert> = {},
  departures: Partial<DepartureInsert>[] = [],
) {
  counter += 1
  const [tour] = await db
    .insert(tours)
    .values({
      slug: `tour-${counter}`,
      name: `測試行程 ${counter}`,
      area: '東北亞',
      country: '日本',
      region: '北海道',
      days: 5,
      type: '團體',
      summary: '測試用',
      description: '測試用',
      status: 'published',
      ...overrides,
    })
    .returning()
  if (!tour) throw new Error('新增行程失敗')

  const inserted = departures.length
    ? await db
        .insert(tourDepartures)
        .values(
          departures.map((d) => {
            const departDate = d.departDate ?? '2026-12-10'
            return {
              returnDate: addDays(departDate, 4),
              price: 30000,
              totalSeats: 20,
              seatsLeft: 10,
              status: 'open' as const,
              ...d,
              departDate,
              tourId: tour.id,
            }
          }),
        )
        .returning()
    : []

  return { tour, departures: inserted }
}
