// packages/core 對外只開放這些：Bot、Worker、AI 工具都從這裡取用
export { createDatabase, type Database } from './db/client.js'
export { createCatalog, type Catalog } from './queries/catalog.js'
export {
  createChatStore,
  type BotReply,
  type ChatStore,
  type RecentMessage,
  type RecentSearch,
  type UserMessage,
} from './chat/chatStore.js'
export type { RecentTour, ToolCallLog } from './db/schema.js'
export { tourFilterSchema, type TourFilter, type TourFilterInput } from './queries/filters.js'
export type {
  Departure,
  DepartureSummary,
  Faq,
  ItineraryDay,
  TourDetail,
  TourSummary,
} from './queries/types.js'
export { todayInTaipei } from './dates.js'
// pnpm eval 用固定日期重建測試資料
export { seedDatabase } from './seed/seed.js'
