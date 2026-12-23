/** 已經連上的 Tunnel：不管用 ngrok 還是 cloudflared，後面設定 LINE 的流程都一樣 */
export type OpenTunnel = {
  url: string
  close: () => Promise<void>
}
