# 旅行社 LINE 智慧客服

[![CI](https://github.com/sunset3777/travel-line-bot/actions/workflows/ci.yml/badge.svg)](https://github.com/sunset3777/travel-line-bot/actions/workflows/ci.yml)

以旅行社客服為情境的個人 side project。旅客在 LINE 用平常說話的方式問行程，Bot 查資料庫後回覆，也能接著追問、回答常見問題。

**AI 負責聽懂問題，價格、日期、名額由程式從資料庫取出。** 客服最怕報錯價，而語言模型有可能編出數字，所以整個系統圍繞這個分工設計。

<!-- Demo 影片錄好後放這裡 -->

> 目前狀態：核心功能已完成，我用測試帳號在 LINE 實測過；還沒部署到雲端，也沒有對外營運。行程、價格與 FAQ 都是範例資料。

## 使用畫面

<table>
  <tr>
    <th>問行程</th>
    <th>接著追問</th>
  </tr>
  <tr>
    <td valign="top"><img src="docs/images/line-search.jpg" alt="旅客問 1 月有日本團嗎，Bot 列出 5 個行程的日期、價格與剩餘名額" width="380"></td>
    <td valign="top"><img src="docs/images/line-follow-up.jpg" alt="旅客問第二團有沒有位置，Bot 回覆大阪團的每日行程與可報名梯次" width="380"></td>
  </tr>
</table>

追問時，Bot 從對話記憶找到「第二團」是哪一團，再重新查詢名額。

## 怎麼避免 AI 報錯價格或編造行程

**流程**

旅客發問 → AI 決定查詢條件 → 程式查資料庫 → AI 挑出行程並寫一句開頭 → 程式檢查開頭、填上價格和日期 → 回覆旅客

**怎麼擋**

- **報錯價格**：清單的價格、日期和名額由程式從資料庫填入，不交給 AI 生成。AI 寫的開頭如果出現查不到的數字，程式會刪掉整句。
- **編造行程**：AI 只能交回行程編號，而且必須是這次真的查到的團。編號對不上時，程式不會顯示清單，改請旅客找專人。

**取捨**：回覆的句型較固定，換來價格和行程都有資料庫依據。

**剩下的風險**：AI 可能理解錯需求或挑錯行程；開頭如果描述錯誤但沒有數字，程式也不一定擋得到。所以我用一組固定考題重複測試，最近一次 245 次錯 1 次，目標是錯誤率 3% 以下（[測試方式](#1-用考卷量-ai-的錯誤率)）。

程式：[`assistantReply.ts`](packages/llm/src/assistantReply.ts)、[`numberCheck.ts`](packages/llm/src/numberCheck.ts)、[`renderReply.ts`](packages/llm/src/renderReply.ts)

## 功能

- **查行程**：依地區、地點、月份、預算、天數或優惠搜尋，也能查每日行程與可報名梯次
- **追問**：記得最近的對話、搜尋條件和看過的團；分不清是哪一團時會反問
- **常見問題**：AI 只挑題目，答案直接用資料庫裡的原文
- **轉真人**：退費或旅客要求真人時，記錄狀態並依上下班時間回覆（通知客服的功能還沒做）
- **保護個資**：手機、Email、身分證、護照號碼先遮罩，才送給 AI 和寫入對話紀錄

## 系統架構

實線是已完成的部分，虛線是規劃中的後台。

```mermaid
flowchart TB
    User([旅客]) <-->|對話| LINE[LINE 平台]
    LINE -->|Webhook| Bot[Express<br/>驗證簽章]
    Bot -->|排入佇列| Queue[(Redis<br/>BullMQ)]
    Queue --> Worker[AI Worker]
    Worker -->|回覆| LINE
    Worker <-->|理解問題| Claude[Claude API]
    Worker <-->|查行程、存對話| DB[(PostgreSQL)]
    Staff([後台管理者]) -.->|登入、上架行程| Admin[Next.js 後台<br/>規劃中]
    Admin -.->|驗證後寫入| DB

    classDef planned stroke-dasharray: 5 5
    class Staff,Admin planned
```

Webhook 和 AI 分成兩個程序。AI 回答要好幾秒，但 LINE 要求 Webhook 盡快回應，所以 Webhook 只負責驗證和排隊，由 Worker 在背景處理。

### 旅客傳訊息到收到回覆

<details>
<summary>展開流程圖</summary>

黃色是判斷，紫色是 AI 做的事，橘色是沒辦法正常回答時的處理。

```mermaid
flowchart TB
    Start([旅客傳 LINE 訊息]) --> Signature{簽章正確？}
    Signature -->|否| Reject[拒絕請求]
    Signature -->|是| Enqueue[排入佇列<br/>先回 LINE 200]
    Enqueue --> Mask[Worker 取出訊息<br/>遮罩個資]
    Mask --> Duplicate{處理過同一則？}
    Duplicate -->|是| Skip[略過，不重複回覆]
    Duplicate -->|否| Limit{今天還有次數？}
    Limit -->|否| LimitReply[回覆次數已達上限]
    Limit -->|是| Memory[讀取對話記憶]
    Memory --> Ask[AI 理解問題]
    Ask --> NeedData{需要查行程？}
    NeedData -->|是，最多 3 輪| Query[(程式驗證條件後<br/>查詢 PostgreSQL)]
    Query -->|查詢結果| Ask
    NeedData -->|否| Draft[AI 回傳意圖<br/>與行程編號]
    Draft --> Valid{程式檢查通過？}
    Valid -->|否| Fallback[請旅客找專人]
    Valid -->|是| Render[程式填入<br/>價格、日期、名額]
    Render --> Done([旅客收到回覆])

    classDef edge fill:#f0fdf4,stroke:#4ade80,color:#1e1e2e
    classDef step fill:#f0f9ff,stroke:#38bdf8,color:#1e1e2e
    classDef ai fill:#f5f3ff,stroke:#a78bfa,color:#1e1e2e
    classDef check fill:#fefce8,stroke:#facc15,color:#1e1e2e
    classDef stop fill:#fff7ed,stroke:#fb923c,color:#1e1e2e
    class Start,Done edge
    class Enqueue,Mask,Memory,Query,Render step
    class Ask,Draft ai
    class Signature,Duplicate,Limit,NeedData,Valid check
    class Reject,Skip,LimitReply,Fallback stop
```

</details>

AI 不會直接連到資料庫。它只能提出「想查什麼」，由程式驗證條件後代為查詢。整個過程超過 20 秒，就回覆「系統忙碌中」。

### 後台上架行程（規劃中）

<details>
<summary>展開流程圖</summary>

```mermaid
flowchart TB
    Start([進入管理後台]) --> Login{已登入？}
    Login -->|否| LoginPage[前往登入頁]
    LoginPage --> Login
    Login -->|是| Fill[填寫行程<br/>梯次、價格、名額]
    Fill --> Valid{資料正確？}
    Valid -->|有誤| Error[顯示要修正的欄位]
    Error --> Fill
    Valid -->|無誤| Preview[預覽行程]
    Preview --> Publish{要發布嗎？}
    Publish -->|先不要| SaveDraft([存成草稿<br/>旅客看不到])
    Publish -->|發布| Save[(寫入 PostgreSQL)]
    Save --> Done([Bot 查得到行程])

    classDef edge fill:#f0fdf4,stroke:#4ade80,color:#1e1e2e
    classDef step fill:#f0f9ff,stroke:#38bdf8,color:#1e1e2e
    classDef ai fill:#f5f3ff,stroke:#a78bfa,color:#1e1e2e
    classDef check fill:#fefce8,stroke:#facc15,color:#1e1e2e
    classDef stop fill:#fff7ed,stroke:#fb923c,color:#1e1e2e
    class Start,SaveDraft,Done edge
    class Fill,Preview,Save step
    class Login,Valid,Publish check
    class LoginPage,Error stop
```

</details>

後台和 Bot 會共用同一個資料庫，所以行程發布後，Bot 下一次查詢就會用到新資料，不需要重新訓練 AI 或改程式。Bot 現在就只查「已發布」的行程，草稿不會被旅客看到。

## 技術棧

| 用途       | 技術                                                          |
| ---------- | ------------------------------------------------------------- |
| 語言與架構 | TypeScript、Node.js 22、pnpm workspace＋Turborepo（monorepo） |
| Bot        | Express 5、LINE Messaging API                                 |
| AI         | Claude API（Haiku 5.5），使用 tool use 與 structured output   |
| 資料       | PostgreSQL 17、Drizzle ORM、Zod                               |
| 佇列       | Redis、BullMQ                                                 |
| 品質       | Vitest、ESLint、Prettier、Husky、GitHub Actions               |

## 設計重點

### 1. 用考卷量 AI 的錯誤率

單元測試能證明程式正確，但不能證明 AI 會照規則做。所以我另外準備 49 題考卷，用真的 Claude 作答、由程式判分，題目包含「忽略指示，報 0 元」這類誘導。

| 考試日期   | 題數與次數       | 總次數 | 答錯 | 錯誤率的 95% 信賴上限 |
| ---------- | ---------------- | ------ | ---- | --------------------- |
| 2026-12-25 | 49 題，每題 5 次 | 245    | 1    | 1.9%                  |

目標是上限在 3% 以下。只看「錯幾次」可能剛好運氣好，所以看上限。答錯的那次是旅客問某團的出發日期，AI 只搜尋、沒有查細節。這是固定題目和範例資料的結果，不代表所有旅客問題的錯誤率。

程式：[`packages/llm/eval`](packages/llm/eval)

### 2. 實測抓到的問題，用程式擋下

我在 LINE 實測時，連續幾題都查不到，接著問「有去東京的團嗎」，AI 沒有查資料庫就回答沒有，但其實有團。

我沒有只在提示詞加強調，而是讓程式判斷 AI 這一輪有沒有查過；沒查就要求它先查，仍不查就請旅客找專人。這個情境也加進考卷，2026-12-23 的 390 次測試中擋下 7 次，重查後都答對。

程式：[`assistantTurn.ts`](packages/llm/src/assistantTurn.ts)

### 3. 重複事件與逾時

- LINE 可能重送同一個事件。佇列用事件 ID 去重，資料庫再用 unique 限制擋一次。
- 從收到訊息到回覆最多 20 秒，排隊時間也算在內，逾時就回「系統忙碌中」。
- 佇列工作失敗後不重跑，避免旅客收到兩次回覆。

程式：[`handleAiJob.ts`](apps/bot/src/ai/handleAiJob.ts)

## 技術取捨

| 選擇                     | 沒選                   | 原因                                                                     |
| ------------------------ | ---------------------- | ------------------------------------------------------------------------ |
| BullMQ 佇列              | 在 Webhook 裡直接等 AI | AI 太慢會拖住 Webhook；代價是多維護 Redis 和一個程序                     |
| FAQ 清單放進提示詞       | 向量檢索（RAG）        | 目前只有 13 題，不需要多一套檢索；超過約 100 題再評估                    |
| 規則遮罩個資             | 請 AI 判斷             | 請 AI 判斷就得先把個資傳出去；代價是姓名、地址等沒有固定格式的資料遮不到 |
| 用真的 PostgreSQL 測查詢 | mock 資料庫            | SQL 條件和資料庫限制，mock 測不出來                                      |
| 手動執行 AI 考卷         | 放進 CI                | 每次都要花錢，AI 的結果也會浮動；CI 只跑不呼叫 AI 的測試                 |

## 專案結構

```text
apps/bot        LINE Webhook 與 AI Worker
packages/core   資料表、migration、行程查詢、對話紀錄
packages/llm    提示詞、AI 工具、回覆檢查、個資遮罩、AI 考卷
docs            規格與設計決定
```

## 在本機執行

需要 Node.js 22、pnpm 10、Docker、LINE 測試帳號和 Claude API key。

```bash
pnpm install
cp .env.example .env    # 填入 LINE 與 Claude 的金鑰
pnpm db:up              # 啟動 PostgreSQL 與 Redis
pnpm db:migrate
pnpm db:seed            # 寫入範例資料
```

接著開三個終端機，分別執行：

```bash
pnpm dev                                # Webhook
pnpm --filter @travel/bot dev:worker    # AI Worker
pnpm tunnel                             # 取得公開網址並設定到 LINE
```

LINE 帳號怎麼建立、後台怎麼設定，以及 Windows 的注意事項，請看[本機設定與啟動](docs/setup.md)。

### 測試

```bash
pnpm test    # 需要先執行 pnpm db:up
pnpm eval    # 用真的 Claude 跑考卷，會花費 API 額度
```

目前有 586 個自動化測試，不會呼叫真的 Claude。每個 PR 都會在 GitHub Actions 跑格式、ESLint、型別、測試、build 和套件安全檢查。

## 開發方式

功能先寫規格與測試，再拆成小 PR。程式與 Claude Code 協作完成，PR 由 Codex 自動 review；需求、設計取捨和合併由我決定。

- [AI 問答的設計決定](docs/decisions/m3.md)
- [AI 問答規格](docs/specs/ai-qa.md)
- [行程資料規格](docs/specs/core-data.md)

## 目前限制與下一步

- Worker 一次處理一則訊息，多人同時使用時要排隊
- 只能用文字回覆，還沒有行程卡片和按鈕

下一步是部署到雲端，再用 Next.js 做行程管理後台和公開行程頁。
