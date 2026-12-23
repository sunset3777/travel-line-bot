# 規格：行程資料層（packages/core）與範例資料（seed）

> 里程碑：M2。狀態：已實作（2026-11-24）。資料庫工具：Drizzle ORM（postgres.js 驅動）。

## 目的

讓 Bot（M3 起的 AI 問答、M4 的按鈕與卡片）有真實結構的行程資料可查。
Bot 與 Worker **只透過 `packages/core` 的唯讀查詢函式**讀資料，不直接寫 SQL，
這樣 M5 換成 Payload 管資料表時，只需要改 `packages/core` 內部。

## 範圍

做：

- `packages/core`：資料表定義、migration、唯讀查詢函式、seed 腳本
- 資料表：`tours`、`tour_departures`、`itinerary_days`、`faqs`
- 20 團已發布的範例行程（原 6–10 團，2026-12-23 擴充：第二批路線參考市面上常見的團體行程）、10–15 題範例 FAQ
- 指令：`pnpm db:migrate`、`pnpm db:seed`

不做（之後的里程碑）：

- FAQ／行程 embedding 與向量檢索（M3）
- `line_users`、`chat_logs`（M3）、`inquiries`（M4）
- Payload 後台（M5）

## 資料表

金額一律用整數新台幣（元）。日期用 `date`（不含時間），時區以 Asia/Taipei 計算「今天」。

### tours

| 欄位                    | 型別        | 說明                               |
| ----------------------- | ----------- | ---------------------------------- |
| id                      | uuid PK     |                                    |
| slug                    | text unique | 網址用，例：`japan-hokkaido-5d`    |
| name                    | text        | 行程名稱                           |
| country                 | text        | 國家，例：日本                     |
| region                  | text        | 地區，例：北海道                   |
| destinations            | text[]      | 會去的地方，見下方說明             |
| days                    | int         | 天數（≥1）                         |
| type                    | text        | 團體／自由行／郵輪…                |
| tags                    | text[]      | 例：賞雪、溫泉                     |
| summary                 | text        | 簡介（卡片用，約 60 字內）         |
| description             | text        | 內文                               |
| cover_image_url         | text null   | 公開 HTTPS 圖片網址                |
| official_url            | text null   | 官網連結                           |
| is_hot / is_promo       | boolean     | 熱門、優惠標記                     |
| is_sample               | boolean     | 範例資料（畫面要標示「範例資料」） |
| status                  | text        | `draft`／`published`／`archived`   |
| published_at            | timestamptz |                                    |
| created_at / updated_at | timestamptz |                                    |

#### 會去的地方（`destinations`）

一團會去好幾個地方，`country`、`region` 只能各記一個（東京團的地區是「關東」、瑞士德國團的國家是「瑞士」），旅客問東京、德國就查不到。

- 填什麼：會帶旅客去玩的地方，停半天也算。只是出發、轉機、集合的不填。國家、地區不用重複填。
- 不從名稱、簡介的文字猜：文字會提到出發地（「基隆出發」的沖繩郵輪），要一直補例外規則。
- 核對：`findDestinationProblems(tour)` 用每日行程檢查，範例行程由測試檢查，之後後台儲存時用同一套：
  - 整格沒填
  - 漏填：每日行程標題（用 `→` 分段）有地點沒填。不是地點的片段（「自由活動」）列進 `titlesWithoutPlace`，代表人看過了
  - 填錯：這團的名稱、簡介、內文、每日行程都沒有這個地點
  - 填到出發地：第一天標題 `→` 前面那段（沒有 `→` 就是整個標題）
  - 抓不到：每日行程自己漏寫或寫錯；只寫在景點或內文的地點漏填
- 地點變多、別名和上下層關係（日本 > 關東 > 東京）常出問題時，再改成獨立的地點表。

### tour_departures（出團梯次）

| 欄位        | 型別    | 說明                                  |
| ----------- | ------- | ------------------------------------- |
| id          | uuid PK |                                       |
| tour_id     | uuid FK | 刪除行程時一併刪除                    |
| depart_date | date    |                                       |
| return_date | date    | ≥ depart_date                         |
| price       | int     | 每人售價（元，>0）                    |
| total_seats | int     | ≥0                                    |
| seats_left  | int     | 0 ≤ seats_left ≤ total_seats          |
| status      | text    | `open`／`full`／`closed`／`cancelled` |

### itinerary_days（每日行程）

| 欄位    | 型別    | 說明                          |
| ------- | ------- | ----------------------------- |
| id      | uuid PK |                               |
| tour_id | uuid FK |                               |
| day     | int     | 第幾天，(tour_id, day) unique |
| title   | text    | 當天標題                      |
| spots   | text[]  | 景點                          |
| meals   | text    | 例：早／午／晚                |
| hotel   | text    | 住宿                          |

### faqs

| 欄位       | 型別    | 說明                          |
| ---------- | ------- | ----------------------------- |
| id         | uuid PK |                               |
| category   | text    | 報名付款／取消退費／簽證護照… |
| question   | text    |                               |
| answer     | text    |                               |
| sort_order | int     |                               |
| is_sample  | boolean | 範例內容，待業主提供正式版    |

## 查詢函式（全部唯讀）

用法：`const catalog = createCatalog(db)`，再呼叫 `catalog.searchTours(...)` 等。測試時可傳 `{ today: () => '2026-11-24' }` 固定日期。

所有輸入先用 zod 驗證，不合法直接丟錯。「今天」由呼叫端傳入（預設取 Asia/Taipei 今天），方便測試。

### 「可報名梯次」的定義

`status = 'open'`、`seats_left > 0`、`depart_date > 今天`（當天出發的不算）。

### `searchTours(filter, options?)` → `TourSummary[]`

條件都選填：`area`、`country`、`region`、`place`（國家、地區、會去的地方，任一個相同就符合）、`month`（`YYYY-MM`）、`year`（西元年，只看那一年出發的梯次）、`maxPrice`、`days`、`type`、`tags`（全部符合）、`promoOnly`（`true` 只列 `is_promo` 的行程；`false` 等於沒填）、`limit`（預設 10，上限 20）。

規則：

1. 只回 `published` 的行程
2. 行程至少要有一個「可報名梯次」符合 `month`、`year`、`maxPrice`，否則不列出
3. `priceFrom` 是符合條件的可報名梯次中的最低價；`nextDeparture` 是其中最早的一梯，`price` 是那一梯自己的價格（不一定等於 `priceFrom`）
4. 排序：熱門優先 → `nextDeparture` 早的優先 → 名稱
5. 查無資料回空陣列（不丟錯）

`TourSummary`：`id, slug, name, area, country, region, days, type, tags, summary, coverImageUrl, isHot, isPromo, isSample, priceFrom, nextDeparture { id, departDate, price, seatsLeft }`

### `getTourDetail(idOrSlug, options?)` → `TourDetail | null`

回傳行程全部欄位＋每日行程（依 day 排序）＋可報名梯次（依日期排序）。
不是 `published` 或找不到 → `null`。

### `getDepartures(tourId, fromDate?)` → `Departure[]`

列出該行程 `fromDate`（預設今天）之後的可報名梯次，依日期排序。行程未發布 → 空陣列。

### `listPlaces()` → `string[]`

已發布行程的國家、地區、會去的地方，不重複、順序固定。額滿的團也列，草稿不列。

### `listFaqs(category?)` → `Faq[]`

依 `category`、`sort_order` 排序。M3 再加向量版 `searchFaq(query)`。

## Seed

- `pnpm db:seed`：清空上述四張表後重新寫入範例資料，可重複執行
- `NODE_ENV=production` 時拒絕執行
- 範例資料放 `packages/core/src/seed/data/`，用 TypeScript 寫、套用與資料表相同的 zod 檢查
- 梯次日期以「執行當天」往後推算（例如 +20、+45、+80 天），避免 Demo 時資料過期
- 每團 2–4 個梯次，至少有一團全部額滿、一團含已取消梯次，用來測邊界情況

## 測試

- 純邏輯（輸入驗證、可報名判斷、日期推算）：單元測試
- 查詢函式：連真實 Postgres 的整合測試，使用 `TEST_DATABASE_URL`（與開發資料庫分開）
  - 本機：`pnpm db:up` 第一次建立容器時會一併建立 `travel_test`（`docker/postgres-init/`）；未設定 `TEST_DATABASE_URL` 時整合測試標示為略過並印出提醒
  - CI：GitHub Actions 加 Postgres 服務；CI 環境未設定時直接失敗，不准略過

## 驗收條件

- [ ] `pnpm db:up && pnpm db:migrate && pnpm db:seed` 在乾淨環境可一次成功
- [ ] 20 團範例行程、10–15 題 FAQ 寫入資料庫
- [ ] 查詢函式的整合測試全部通過（含額滿、已取消、未發布、當天出發等邊界）
- [ ] `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test` 通過，CI 綠燈
