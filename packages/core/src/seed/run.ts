import { z } from 'zod'
import { createDatabase } from '../db/client.js'
import { todayInTaipei } from '../dates.js'
import { seedDatabase } from './seed.js'

// pnpm db:seed：寫入範例行程與 FAQ（會先清空這幾張表）
if (process.env.NODE_ENV === 'production') {
  console.error('正式環境不可執行 seed，會清空行程資料')
  process.exit(1)
}

const url = z.url({ error: '請在 .env 設定 DATABASE_URL' }).parse(process.env.DATABASE_URL)
const { db, close } = createDatabase(url)

try {
  const result = await seedDatabase(db, todayInTaipei())
  console.log(`✅ 已寫入範例資料：行程 ${result.tours} 團、FAQ ${result.faqs} 題`)
} finally {
  await close()
}
