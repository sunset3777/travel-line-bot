import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  type AnyPgColumn,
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
    // 會帶旅客去玩的地方（不含出發地、轉機地）。一團會去好幾個地方，country、region 只能各記一個
    destinations: text('destinations')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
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

// ---- AI 問答（M3）：旅客狀態、搜尋紀錄、對話紀錄。規格：docs/specs/ai-qa.md「資料表」----

export const lineUserModes = ['ai', 'waiting_human'] as const
export const chatRoles = ['user', 'bot'] as const
export const replyStatuses = ['replied', 'pushed', 'undelivered', 'failed'] as const

// 回覆中實際顯示給旅客的團（最多 5 團、30 天）。只存 ID 和名稱，不存價格：報價每次重查
export type RecentTour = { tourId: string; name: string; viewedAt: string }

// AI 這一輪呼叫了哪些工具。只存工具名稱和參數，不存查詢結果（結果含價格，而且可以重查）
export type ToolCallLog = { name: string; input: unknown }

export const lineUsers = pgTable(
  'line_users',
  {
    userId: text('user_id').primaryKey(),
    mode: text('mode', { enum: lineUserModes }).notNull().default('ai'),
    modeUpdatedAt: timestamp('mode_updated_at', { withTimezone: true }).notNull().defaultNow(),
    // 第一次轉真人的時間，M4 排隊依這個排序
    handoffRequestedAt: timestamp('handoff_requested_at', { withTimezone: true }),
    recentTours: jsonb('recent_tours')
      .$type<RecentTour[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    dailyAiCount: integer('daily_ai_count').notNull().default(0),
    // daily_ai_count 是哪一天（台北日期）的次數；日期不同就視為 0
    dailyCountDate: date('daily_count_date', { mode: 'string' }),
    ...timestamps,
  },
  (table) => [check('line_users_daily_ai_count', sql`${table.dailyAiCount} >= 0`)],
)

export const searchHistory = pgTable(
  'search_history',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id')
      .notNull()
      .references(() => lineUsers.userId, { onDelete: 'cascade' }),
    // zod 驗證過的 search_tours 參數
    filter: jsonb('filter').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('search_history_user_created_idx').on(table.userId, table.createdAt)],
)

export const chatLogs = pgTable(
  'chat_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id')
      .notNull()
      .references(() => lineUsers.userId, { onDelete: 'cascade' }),
    // 旅客訊息才有；unique 用來去重（LINE 重送同一事件時不重複處理）
    webhookEventId: text('webhook_event_id').unique(),
    role: text('role', { enum: chatRoles }).notNull(),
    // Bot 回覆的是哪一則旅客訊息（後台對話紀錄頁把一問一答配對）
    inReplyToId: uuid('in_reply_to_id').references((): AnyPgColumn => chatLogs.id, {
      onDelete: 'cascade',
    }),
    // 遮罩個資後的文字，不存原文
    textMasked: text('text_masked').notNull(),
    intent: text('intent'),
    model: text('model'),
    handedOff: boolean('handed_off').notNull().default(false),
    replyStatus: text('reply_status', { enum: replyStatuses }),
    // AI 回覆失敗的原因（例 unknown_tour_id）；成功為 null
    failure: text('failure'),
    // AI 寫的那句說明被丟掉、只送程式組的內容
    messageDropped: boolean('message_dropped').notNull().default(false),
    toolCalls: jsonb('tool_calls').$type<ToolCallLog[]>(),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    cacheReadTokens: integer('cache_read_tokens'),
    latencyMs: integer('latency_ms'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // 旅客訊息一定有 webhookEventId，Bot 回覆一定沒有
    check(
      'chat_logs_event_id_by_role',
      sql`(${table.role} = 'user') = (${table.webhookEventId} is not null)`,
    ),
    index('chat_logs_user_created_idx').on(table.userId, table.createdAt),
  ],
)
