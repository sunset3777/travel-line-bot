# 規格：`pnpm live` 合併後自動更新

## 背景

Demo 期間 Bot 跑在開發者的電腦上。PR 合併到 `main` 後，要有人在電腦前 `git pull` 才會生效，出國時做不到。

`pnpm dev` 的自動重開（見 `ai-qa.md`「佇列與 Worker」）只處理「檔案變了」，不會去 GitHub 拿新版；而且 Windows 重開程式是直接強制結束，正在回答的旅客會收不到回覆。

## 目標

執行 `pnpm live` 之後，合併到 `main` 的版本會在幾分鐘內自動上線。新版有問題就留在舊版，不中斷正在回答的訊息。

## 使用方式

在**獨立資料夾**執行（git worktree），才不會動到正在開發的檔案：

```powershell
git worktree add --detach ..\travel-line-bot-live origin/main
Copy-Item .env ..\travel-line-bot-live\.env
cd ..\travel-line-bot-live
pnpm install
pnpm live      # Webhook＋Worker＋Tunnel＋自動更新
```

`pnpm live` 和 `pnpm dev`、`dev:worker`、`pnpm tunnel` 不能同時開（埠號衝突、兩個 Worker 搶訊息、兩條 Tunnel 互相蓋掉 LINE 的網址）。

## 行為

1. 啟動時檢查 git：不是 detached HEAD，或有未提交的修改，就停止並說明。這是為了避免在開發資料夾誤跑。
2. 編譯後啟動 Webhook 與 Worker（跑 `dist`，不用 `tsx watch`）。程式意外結束，或 20 秒內沒有準備好時，關掉並在 5 秒後重開。
3. 啟動後立刻檢查一次，之後每 2 分鐘 `git fetch origin main`。版本沒變就不做事。網路不通只記 log，下次再試。
4. 有新版時，依改到的檔案決定要做什麼：

   | 改到的檔案                                                   | 動作              |
   | ------------------------------------------------------------ | ----------------- |
   | `pnpm-lock.yaml`、任何 `package.json`、`pnpm-workspace.yaml` | `pnpm install`    |
   | `packages/core/drizzle/`                                     | `pnpm db:migrate` |
   | 只有文件（`docs/`、`.github/`、`.claude/`、`*.md`）          | 只換版本，不重開  |
   | 其他                                                         | 編譯後重開        |

   順序：切換版本 → 安裝 → 編譯 → migration → 重開。

5. 重開前先請舊程式收尾：Worker 不再拿新工作，等手上的訊息回答完；Webhook 處理完進行中的請求。最多等 30 秒，逾時才強制結束。兩個程式各自重開，Webhook 不等 Worker，才不會停太久漏收訊息。
6. 新程式要在 20 秒內回報「準備好了」（Webhook 開始聽埠號、Worker 連上 Redis）才算成功。
7. 失敗處理：
   - 安裝、編譯、migration 失敗：切回原版本並重新編譯，正在跑的程式不受影響。
   - 新版啟動失敗：切回原版本、編譯、重開。
   - 失敗的版本不再重試，等 `main` 出現下一個版本。

8. Tunnel（`dev-tunnel.md` 的 `pnpm tunnel`）一起啟動，但更新時不重開，因為重開時會漏收訊息，用 Cloudflare 還會換網址。長時間執行請用 ngrok（固定網址）。以下情況會在 60 秒後重新開一條，並自動設定到 LINE：
   - ngrok 連不上、`cloudflared` 結束，或網址一直設定不成功。
   - 90 秒內沒有準備好（例如 `cloudflared` 還在跑，卻一直連不上）：先關掉它再重開。
   - 每 5 分鐘請 LINE 測試一次 Webhook，連續失敗 3 次。

## 已知限制

- Tunnel 沒有斷線但 LINE 連不到時，最久約 15 分鐘才會重開，期間的訊息收不到。
- 重開 Webhook 時約有 1 秒收不到訊息。LINE 後台開啟「Webhook 重送」可補回。
- 退回舊版不會還原 migration。所以 migration 要向下相容（先加欄位，下一版再刪舊欄位）。
- `pnpm live` 自己的程式更新後，要手動重開才會生效。
- 電腦重開機後不會自動啟動。

## 程式結構與測試

- `apps/bot/src/lifecycle.ts`：Webhook 與 Worker 共用的「準備好了」與「請收尾」。Windows 沒有真正的 SIGTERM，`kill()` 會直接強制結束，所以改用 Node 的 IPC 訊息通知。
- `apps/bot/src/devtools/autoUpdate/planUpdate.ts`：改到的檔案 → 要做的動作（純函式）。
- `apps/bot/src/devtools/autoUpdate/updateOnce.ts`：一次更新的流程，git、指令、重開都由參數傳入，用假的測試成功與各種失敗。
- `apps/bot/src/devtools/watchTunnel.ts`：連續失敗幾次才換 Tunnel，用假的檢查結果測試。
- 啟動子程序與真的 git 不寫自動測試，手動驗收。
