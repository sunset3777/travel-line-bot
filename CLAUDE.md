# 旅行社 LINE BOT

以虛構旅行社為情境的 LINE 官方帳號機器人：旅客查行程、問 FAQ、轉真人客服；旅行社用 Payload 後台上架行程。目前在做**最小範圍 Demo**。

完整背景、所有決定與原因：`docs/project-context.md`（開始任何功能前先讀相關章節）。

## 指令

```bash
pnpm install
pnpm db:up          # 啟動 Postgres（pgvector）與 Redis
pnpm db:migrate     # 套用資料庫 migration（packages/core/drizzle）
pnpm db:seed        # 寫入範例行程與 FAQ（會清空行程相關資料表）
pnpm dev            # 開發模式
pnpm questions      # 列出旅客最近問的問題（--problems 只列失敗、轉真人等）
pnpm questions:export # 匯出最近 24 小時的對話到 exports/（不提交）
pnpm lint           # ESLint
pnpm format:check   # Prettier（pnpm format 自動修正）
pnpm typecheck
pnpm test           # Vitest（整合測試需要 .env 的 TEST_DATABASE_URL）
pnpm build
```

AI Worker 另開終端機跑 `pnpm --filter @travel/bot dev:worker`。`pnpm dev` 會監看 `core`、`llm` 並自動重新編譯，兩個都開著時 Worker 會自動重開（細節見 `docs/specs/ai-qa.md`「佇列與 Worker」）。

提交前 `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test` 都要通過（CI 會跑同樣的檢查）。

## 結構

- `apps/bot`：Express Webhook（`src/server.ts`）。之後加 `src/worker.ts`（BullMQ Worker）
- `packages/core`：資料存取層（Drizzle schema、migration、唯讀查詢 `createCatalog`、seed）。規格 `docs/specs/core-data.md`；改資料表後跑 `pnpm --filter @travel/core db:generate` 產生 migration
- `apps/cms`：一般 Next.js 行程詳細頁＋LIFF 詢問單（M4），M5 再裝 Payload
- `packages/*`：shared、llm（LLM Gateway）、line（Flex 卡片）— 依需要建立

## 決策流程

- **每個新階段（新里程碑）開始時，寫規格之前先跑 `llm-council` skill 的 grill me 模式**：三位委員（Claude、Codex、Claude 反方）出題、匿名互評，再由主席在對話裡一次問一題；問完寫 summary 才開始寫規格
- 重要且之後難改的設計決策（資料表、套件選型、架構分工）用 `llm-council` 的決策模式；紀錄放 `docs/decisions/council/`

## 規則

- **價格、日期、名額一律來自資料庫**；Flex 卡片由程式產生，不由 AI 生成
- AI 只能透過唯讀查詢函式取資料，不寫 SQL、不讀詢問單等個資
- 模型回傳的函式參數、環境變數、Webhook 內容都用 zod 驗證
- Bot 與 Worker 只透過 `packages/core` 讀資料，不直接依賴 Payload 的資料表結構；Payload hook 只呼叫自己的模組
- Webhook 立即回 200，慢的工作丟 BullMQ；用 `webhookEventId` 當 jobId 去重；同一使用者依序處理
- 優先 Reply，replyToken 失效才 Push
- Webhook 路由前面不能加 `express.json()`（簽章驗證需要原始 body）
- ESM + `NodeNext`：相對 import 要寫 `.js` 副檔名
- 純邏輯寫成純函式並附測試（參考 `apps/bot/src/handlers/buildReply.ts`）
- 金鑰只放 `.env`，不提交；開發與正式用不同 LINE Channel
- 程式註解與使用者看到的訊息用繁體中文
