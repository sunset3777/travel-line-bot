# 規格：`pnpm tunnel` 自動更新 Webhook 網址

## 背景

開發時用 Cloudflare 快速 Tunnel（`trycloudflare.com`）讓 LINE 連到本機 Bot。
快速 Tunnel 每次啟動都會拿到新的隨機網址，原本要手動到 LINE Developers Console 改 Webhook URL 再按 Verify。

2026-12-22 起另外支援 ngrok，建議優先使用。原因：Cloudflare 新網址的 DNS 最近要 5～20 分鐘才生效
（[cloudflared #1835](https://github.com/cloudflare/cloudflared/issues/1835)），`pnpm tunnel` 只重試約 30 秒，LINE 會一直回
`400 Invalid webhook endpoint URL`。ngrok 免費帳號有一個固定網址，重開也不會變，不用等 DNS。

## 目標

執行 `pnpm tunnel` 就自動完成：啟動 Tunnel → 取得網址 → 設定 Webhook URL → 驗證。開發者不用進 LINE 後台。

## 選擇哪一種 Tunnel

- `.env` 有填 `NGROK_AUTHTOKEN`：用 ngrok（`@ngrok/ngrok` 套件，隨 `pnpm install` 安裝，不用另外裝程式）。
- 沒填：用 Cloudflare 快速 Tunnel。

[ngrok 免費方案](https://ngrok.com/docs/pricing-limits/free-plan-limits)每月 20,000 次請求、1 GB。`pnpm live` 每 5 分鐘的檢查一個月約 8,640 次，其餘給旅客訊息用。

### 用 ngrok 時

1. 用 `NGROK_AUTHTOKEN` 連線，把 `http://localhost:<PORT>` 接到帳號的固定網址，再執行下面「行為」的第 4、5 步。
2. 斷線時套件會自動重新連線，網址不變；終端機印出斷線與重新連上的紀錄。
3. 連上後程式要持續執行，直到按 Ctrl+C。ngrok 的連線不會讓 Node 保持執行（2026-12-23 Windows 實測，設定完就自己結束），所以要另外留一個計時器。
4. 連不上時印出原因並結束。ngrok 的錯誤訊息會附上填錯的 authtoken，印出前要遮掉。

## 行為（Cloudflare 快速 Tunnel）

1. 啟動 `cloudflared tunnel --url http://localhost:<PORT>`（`PORT` 來自 `.env`，預設 3000）。
   - 執行檔預設 `cloudflared`；可用環境變數 `CLOUDFLARED_BIN` 指定完整路徑。
   - 找不到執行檔時，用繁體中文提示怎麼安裝或設定 `CLOUDFLARED_BIN`，並結束。
2. 從 cloudflared 的輸出找出第一個 `https://<子網域>.trycloudflare.com` 網址。
   - 不可把 `https://api.trycloudflare.com`（cloudflared 內部 API）當成 Tunnel 網址。
   - 同一次執行只處理第一個找到的網址。
3. 等到 cloudflared 輸出 `Registered tunnel connection`（Tunnel 真正連上）才進行下一步。
   太早送出時 LINE 連不到新網址，會回 `400 Invalid webhook endpoint URL`（2026-11-23 實測）。
4. Webhook URL = Tunnel 網址 + `/webhook`（網址結尾若有 `/` 先去掉）。
5. 用 `.env` 的 `LINE_CHANNEL_ACCESS_TOKEN` 呼叫 Messaging API「Set webhook endpoint URL」，
   再呼叫「Test webhook endpoint」驗證。新網址的 DNS 可能要幾秒才生效，所以兩步驟任一失敗時，
   每 5 秒從設定重新來過，最多 6 次。
   - 成功：印出 `✅ Webhook 已更新並驗證成功：<網址>`
   - 401：token 錯誤，不重試，提示檢查 `LINE_CHANNEL_ACCESS_TOKEN`。
   - 全部失敗：印出最後一次的原因（LINE 回傳的訊息），並提醒確認 `pnpm dev` 有在跑。Tunnel 不關閉。
6. cloudflared 的輸出照常顯示在終端機。按 Ctrl+C 時一併關閉 cloudflared。

## 不做

- 不處理 Cloudflare 具名 Tunnel／自己的網域（M5 部署時另做）。
- 不修 Cloudflare 快速 Tunnel 等 DNS 太短的問題：固定網址就不需要等。
- 不修改 OA Manager 的回應設定（Webhook 開關、聊天等仍需第一次手動設定）。

## 測試

純函式 `extractTunnelUrl`、`isTunnelConnected`、`toWebhookUrl` 用 Vitest 測試（`apps/bot/src/devtools/tunnelUrl.test.ts`）。
`openNgrokTunnel` 用假的 ngrok 測試：網址、關閉、斷線紀錄、遮掉 authtoken（`ngrokTunnel.test.ts`）。
呼叫 LINE API 與啟動子程序的部分不寫自動測試，以手動執行 `pnpm tunnel` 驗收。
