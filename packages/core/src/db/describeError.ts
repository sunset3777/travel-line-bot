/** 找出最底層的原因：Drizzle 會把資料庫錯誤包在 cause 裡 */
function rootCause(error: unknown): unknown {
  return error instanceof Error && error.cause !== undefined ? rootCause(error.cause) : error
}

/** 把錯誤轉成命令列看得懂的一段說明；連不上資料庫時提示怎麼處理 */
export function describeError(error: unknown): string {
  const cause = rootCause(error)
  if (!(cause instanceof Error)) return String(cause)
  if ('code' in cause && cause.code === 'ECONNREFUSED') {
    return '連不上資料庫。請先開啟 Docker Desktop，再執行 pnpm db:up'
  }
  return cause.message
}
