import { defineConfig } from 'drizzle-kit'

// 只用來產生 migration 檔（pnpm --filter @travel/core db:generate），不會連資料庫
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
})
