import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { createDatabase } from './client.js'

// pnpm db:migrate：把 drizzle/ 資料夾裡還沒跑過的 migration 套用到資料庫
const url = z.url({ error: '請在 .env 設定 DATABASE_URL' }).parse(process.env.DATABASE_URL)
const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url))
const { db, close } = createDatabase(url)

try {
  await migrate(db, { migrationsFolder })
  console.log('✅ 資料庫已更新到最新結構')
} finally {
  await close()
}
