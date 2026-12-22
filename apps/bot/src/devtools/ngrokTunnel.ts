import ngrok from '@ngrok/ngrok'
import type { OpenTunnel } from './openTunnel.js'

type NgrokListener = { url: () => string | null; close: () => Promise<void> }

export type NgrokForward = (config: {
  addr: number
  authtoken: string
  onStatusChange: (status: string) => void
}) => Promise<NgrokListener>

/**
 * 用 ngrok 開 Tunnel。免費帳號有一個固定網址，重開也不會變，所以沒有等 DNS 生效的問題。
 * 斷線時 ngrok 套件會自己重新連線，這裡只留下紀錄。
 */
export async function openNgrokTunnel(options: {
  authtoken: string
  port: number
  log: (message: string) => void
  forward?: NgrokForward
}): Promise<OpenTunnel> {
  const { authtoken, port, log, forward = ngrok.forward } = options
  const listener = await forward({
    addr: port,
    authtoken,
    onStatusChange: (status) =>
      log(status === 'connected' ? 'ngrok 已連上' : 'ngrok 斷線，會自動重新連線'),
  }).catch((error: unknown) => {
    // ngrok 會把填錯的 authtoken 原封不動寫進錯誤訊息，遮掉才不會跟著終端機截圖外流
    const reason = String(error).replaceAll(authtoken, '（已遮住）')
    throw new Error(`ngrok 連線失敗，請確認 .env 的 NGROK_AUTHTOKEN 和網路：${reason}`)
  })

  const url = listener.url()
  if (!url) throw new Error('ngrok 沒有回傳網址')
  return { url, close: () => listener.close() }
}
