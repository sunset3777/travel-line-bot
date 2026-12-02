import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from './schema.js'

export type Database = ReturnType<typeof createDatabase>['db']

// 建立資料庫連線。用完記得呼叫 close()，否則程式不會結束
export function createDatabase(url: string) {
  const client = postgres(url, { max: 5, onnotice: () => {} })
  const db = drizzle(client, { schema })
  return { db, close: () => client.end() }
}
