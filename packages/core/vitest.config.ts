import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import { defineConfig } from 'vitest/config'

// Vitest 不會自己讀 .env：這裡讀專案根目錄的 .env 交給測試
// CI 沒有 .env 檔，就直接用 CI 設定的環境變數
const rootEnvPath = fileURLToPath(new URL('../../.env', import.meta.url))
const rootEnv = existsSync(rootEnvPath) ? parseEnv(readFileSync(rootEnvPath, 'utf8')) : {}

export default defineConfig({
  test: {
    // 整合測試共用同一個測試資料庫，檔案之間不能平行跑
    fileParallelism: false,
    env: rootEnv,
  },
})
