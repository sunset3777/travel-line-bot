import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'

// 資料表定義。M5 改由 Payload 管理資料表時，只需要調整 packages/core 內部

export const tourStatuses = ['draft', 'published', 'archived'] as const
export const departureStatuses = ['open', 'full', 'closed', 'cancelled'] as const

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}

export const tours = pgTable(
  'tours',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    slug: text('slug').notNull().unique(),
    name: text('name').notNull(),
    // 線別，對應官網分類：東北亞、東南亞、歐洲…
    area: text('area').notNull(),
    country: text('country').notNull(),
    region: text('region').notNull(),
    days: integer('days').notNull(),
    type: text('type').notNull(),
    tags: text('tags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    summary: text('summary').notNull(),
    description: text('description').notNull(),
    coverImageUrl: text('cover_image_url'),
    officialUrl: text('official_url'),
    isHot: boolean('is_hot').notNull().default(false),
    isPromo: boolean('is_promo').notNull().default(false),
    isSample: boolean('is_sample').notNull().default(false),
    status: text('status', { enum: tourStatuses }).notNull().default('draft'),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    check('tours_days_positive', sql`${t.days} >= 1`),
    index('tours_status_idx').on(t.status),
  ],
)

export const tourDepartures = pgTable(
  'tour_departures',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tourId: uuid('tour_id')
      .notNull()
      .references(() => tours.id, { onDelete: 'cascade' }),
    departDate: date('depart_date', { mode: 'string' }).notNull(),
    returnDate: date('return_date', { mode: 'string' }).notNull(),
    price: integer('price').notNull(),
    totalSeats: integer('total_seats').notNull(),
    seatsLeft: integer('seats_left').notNull(),
    status: text('status', { enum: departureStatuses }).notNull().default('open'),
    ...timestamps,
  },
  (t) => [
    check('tour_departures_dates', sql`${t.returnDate} >= ${t.departDate}`),
    check('tour_departures_price_positive', sql`${t.price} > 0`),
    check(
      'tour_departures_seats',
      sql`${t.totalSeats} >= 0 and ${t.seatsLeft} >= 0 and ${t.seatsLeft} <= ${t.totalSeats}`,
    ),
    index('tour_departures_tour_date_idx').on(t.tourId, t.departDate),
  ],
)

export const itineraryDays = pgTable(
  'itinerary_days',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tourId: uuid('tour_id')
      .notNull()
      .references(() => tours.id, { onDelete: 'cascade' }),
    day: integer('day').notNull(),
    title: text('title').notNull(),
    spots: text('spots')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    meals: text('meals').notNull().default(''),
    hotel: text('hotel').notNull().default(''),
  },
  (t) => [unique('itinerary_days_tour_day').on(t.tourId, t.day)],
)

export const faqs = pgTable('faqs', {
  id: uuid('id').primaryKey().defaultRandom(),
  category: text('category').notNull(),
  question: text('question').notNull(),
  answer: text('answer').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  isSample: boolean('is_sample').notNull().default(false),
  ...timestamps,
})
