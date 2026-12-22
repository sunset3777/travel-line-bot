// 開發用：開 Tunnel（有設定 ngrok 就用 ngrok，否則用 Cloudflare 快速 Tunnel），並自動把網址設成 LINE 的 Webhook URL。
// 規格：docs/specs/dev-tunnel.md
import { setTimeout as sleep } from 'node:timers/promises'
import { HTTPFetchError, messagingApi } from '@line/bot-sdk'
import { loadTunnelEnv } from '../env.js'
import { onShutdownRequest, reportReady } from '../lifecycle.js'
import { openCloudflareTunnel } from './cloudflareTunnel.js'
import { openNgrokTunnel } from './ngrokTunnel.js'
import type { OpenTunnel } from './openTunnel.js'
import { toWebhookUrl } from './tunnelUrl.js'
import { watchTunnel } from './watchTunnel.js'

const ATTEMPTS = 6
const RETRY_INTERVAL_MS = 5000
const WATCH_INTERVAL_MS = 5 * 60_000
const CLOSE_TIMEOUT_MS = 3000
// pnpm live 啟動時會帶這個參數：沒有人在電腦前，壞了要自己結束，讓 pnpm live 重新開 Tunnel。
// 不能用「有沒有 process.send」判斷，因為 tsx 執行 pnpm tunnel 時也有
const isManagedByLive = process.argv.includes('--exit-when-broken')

const env = loadTunnelEnv()
const client = new messagingApi.MessagingApiClient({
  channelAccessToken: env.LINE_CHANNEL_ACCESS_TOKEN,
})

let tunnel: OpenTunnel | null = null
// 要在開 Tunnel 之前登記：還在連線時按 Ctrl+C 也要能結束
onShutdownRequest(() => void closeTunnel(0))

try {
  tunnel = await openTunnel()
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
}
await updateWebhook(toWebhookUrl(tunnel.url))

function openTunnel(): Promise<OpenTunnel> {
  if (env.NGROK_AUTHTOKEN) {
    return openNgrokTunnel({
      authtoken: env.NGROK_AUTHTOKEN,
      port: env.PORT,
      log: (message) => console.log(message),
    })
  }
  return openCloudflareTunnel({
    executable: process.env.CLOUDFLARED_BIN || 'cloudflared',
    port: env.PORT,
    onUnexpectedExit: (exitCode) => {
      console.error(`cloudflared 已結束（代碼 ${exitCode}）`)
      process.exit(1)
    },
  })
}

/** 把 LINE 回傳的錯誤整理成一行說明 */
function describeError(error: unknown): string {
  if (error instanceof HTTPFetchError) return `${error.status} ${error.body}`
  return String(error)
}

async function updateWebhook(endpoint: string): Promise<void> {
  console.log(`\nTunnel 已連上，設定 LINE Webhook URL：${endpoint}`)

  let lastReason = ''
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      await client.setWebhookEndpoint({ endpoint })
      const result = await client.testWebhookEndpoint({ endpoint })
      if (result.success) {
        console.log(`\n✅ Webhook 已更新並驗證成功：${endpoint}\n`)
        reportReady()
        if (isManagedByLive) void replaceTunnelWhenBroken(endpoint)
        return
      }
      lastReason = `狀態碼 ${result.statusCode}，${result.reason}`
    } catch (error) {
      if (error instanceof HTTPFetchError && error.status === 401) {
        console.error('\n❌ LINE 拒絕這個 token，請確認 .env 的 LINE_CHANNEL_ACCESS_TOKEN')
        return
      }
      lastReason = describeError(error)
    }
    if (attempt < ATTEMPTS) {
      console.log(`第 ${attempt} 次未成功（${lastReason}），${RETRY_INTERVAL_MS / 1000} 秒後重試…`)
      // 新網址的 DNS 要幾秒才生效
      await sleep(RETRY_INTERVAL_MS)
    }
  }
  console.error(
    `\n⚠️ Webhook 設定或驗證失敗（${lastReason}）。請確認另一個視窗的 pnpm dev 有在跑。\n`,
  )
  if (isManagedByLive) await closeTunnel(1)
}

async function replaceTunnelWhenBroken(endpoint: string): Promise<void> {
  await watchTunnel({
    checkWebhook: async () => (await client.testWebhookEndpoint({ endpoint })).success === true,
    waitForNextCheck: () => sleep(WATCH_INTERVAL_MS),
  })
  console.error('LINE 連續 3 次連不到這條 Tunnel，結束後重新開一條')
  await closeTunnel(1)
}

async function closeTunnel(exitCode: number): Promise<void> {
  // 網路斷掉時 close 可能一直等不到回應，最多等 3 秒
  await Promise.race([tunnel?.close(), sleep(CLOSE_TIMEOUT_MS)]).catch(() => undefined)
  process.exit(exitCode)
}
