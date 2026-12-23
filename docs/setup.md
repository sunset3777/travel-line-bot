# 本機設定與啟動

從零開始，在自己的電腦上把 Bot 接到 LINE 測試帳號。

## 需求

- Node.js 22（見 `.nvmrc`）
- pnpm 10（`corepack enable` 後會自動使用 `package.json` 指定的版本）
- Docker（本機資料庫）

## 第一次設定

1. 安裝套件

   ```bash
   pnpm install
   ```

2. 建立**測試用**的 LINE 官方帳號並啟用 Messaging API
   1. 到 [LINE Official Account Manager](https://manager.line.biz/) 登入，按「建立新帳號」，名稱例如「旅行社（測試）」。
   2. 進入帳號 → 右上「設定」→ 左邊「Messaging API」→「啟用 Messaging API」，選或新建一個提供者（Provider）。
      綁定後無法更換提供者；之後的 LIFF channel 也要建在同一個提供者底下，旅客的 userId 才會一致。
   3. 取得兩個值：
      - **Channel secret**：OA Manager 的「Messaging API」頁面就有，或 [LINE Developers Console](https://developers.line.biz/console/) → Basic settings
      - **Channel access token**：LINE Developers Console → 該 channel →「Messaging API」分頁最下面，按 Issue 產生

3. 建立環境變數檔（注意是 `.env`，不是 `.env.example`；`.env.example` 會被提交到 Git）

   ```bash
   cp .env.example .env                      # macOS / Linux / Git Bash
   Copy-Item .env.example .env               # Windows PowerShell
   ```

   在 `.env` 填入上一步的兩個值。

   要讓 Bot 用 AI 回答，還要填 `ANTHROPIC_API_KEY`（到 [Claude Console](https://platform.claude.com/) 建立）。

4. 啟動資料庫並寫入範例資料（需先安裝並開啟 Docker Desktop）

   ```bash
   pnpm db:up        # PostgreSQL 與 Redis
   pnpm db:migrate   # 建立資料表
   pnpm db:seed      # 寫入範例行程與 FAQ（會清空原本的行程與 FAQ）
   ```

## 啟動

開兩個終端機，分別執行：

```bash
pnpm dev                                # Webhook，並監看共用套件
pnpm --filter @travel/bot dev:worker    # AI Worker
```

第一個終端機看到 `Bot 啟動：http://localhost:3000（Webhook 路徑：/webhook）`，第二個看到 `AI Worker 啟動` 就是成功。LINE 需要公開的 HTTPS 網址，再開一個終端機：

```bash
# 建議：在 .env 填 NGROK_AUTHTOKEN（免費，網址固定）
# 沒填則用 Cloudflare，需先安裝 cloudflared（Windows：winget install --id Cloudflare.cloudflared）
pnpm tunnel
```

`pnpm tunnel` 會開一條 Tunnel（有填 `NGROK_AUTHTOKEN` 用 ngrok，否則用 Cloudflare 快速 Tunnel），並用 `.env` 的 token 自動把網址（加上 `/webhook`）設成 LINE 的 Webhook URL、完成驗證。看到 `✅ Webhook 已更新並驗證成功` 就可以用了。每次開發都跑這個指令就好，不用進 LINE 後台改網址。Cloudflare 的新網址最近常要 5～20 分鐘才生效，遇到 `400 Invalid webhook endpoint URL` 請改用 ngrok。詳見 [pnpm tunnel 的規格](specs/dev-tunnel.md)。

> Windows 剛裝完 pnpm 或 cloudflared 出現「無法辨識」或「找不到 cloudflared」：把 VS Code / 終端機整個關掉重開，
> 或在目前視窗執行
> `$env:Path = [Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [Environment]::GetEnvironmentVariable("Path","User")`；
> 也可以在 `.env` 設定 `CLOUDFLARED_BIN` 為 cloudflared 的完整路徑。

第一次設定時，還要到 LINE Developers Console 的 Messaging API 分頁開啟 **Use webhook**。

接著在 LINE Official Account Manager →「設定」→「回應設定」：

| 項目               | 設定     | 原因                                                      |
| ------------------ | -------- | --------------------------------------------------------- |
| 聊天               | 開       | 之後轉真人客服要用（可與 Webhook 同時開）                 |
| 加入好友的歡迎訊息 | 關       | Bot 自己會送歡迎訊息，開著會重複                          |
| Webhook            | 開       | 訊息才會送到 Bot                                          |
| 回應時間           | 關       | 上下班由 Bot 判斷；開著的話非回應時間會跑 LINE 的自動回應 |
| 回應方式           | 手動聊天 | 不要選「＋自動回應訊息」，不然會跟 Bot 重複回覆           |

用手機掃 LINE Developers Console「Messaging API」分頁上的 QR code 加好友，會收到歡迎訊息。傳「1 月有日本團嗎？」，Bot 會列出符合的行程。

## 健康檢查

`GET /health` 回傳 `{"ok":true}`。
