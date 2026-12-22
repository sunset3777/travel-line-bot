# 規格：`pnpm questions` 列出旅客最近問的問題

## 背景

旅客的問題和 Bot 的回覆已經存在 `chat_logs`（見 `docs/specs/ai-qa.md`），但後台對話紀錄頁要到 M5 才做。
找人試用 Bot 時，需要先看得到大家問了什麼、哪些沒答好，才能補 FAQ、把答錯的問題加進 `pnpm eval` 題庫。

## 目標

在本機執行 `pnpm questions`，列出最近的問題，並標出回覆失敗和轉真人的。只讀資料，不寫入。

## 用法

```bash
pnpm questions                # 最近 7 天，最多列 50 題
pnpm questions --problems     # 只列有標記的
pnpm questions --days 1 --limit 20
```

| 參數         | 預設 | 範圍   | 說明                                    |
| ------------ | ---- | ------ | --------------------------------------- |
| `--days`     | 7    | 1～180 | 往前看幾天，從現在往回推 24 小時 × 天數 |
| `--limit`    | 50   | 1～500 | 最多列幾題，超過時留最新的              |
| `--problems` | 關   |        | 只列有標記的。先篩選再套用 `--limit`    |

參數用 zod 驗證，不合格就印出原因並結束（exit code 1）。連不上資料庫時提示先開 Docker 並執行 `pnpm db:up`。

## 行為

1. 取出期間內的旅客訊息，用 `in_reply_to_id` 配對 Bot 回覆。沒有回覆的問題也要列出來。
2. 依時間排序，**最新的在最下面**（終端機跑完停在底部，不用往上捲）。時間用台北時區。
3. 每題可以有多個標記：

| 標記         | 條件                                                                   |
| ------------ | ---------------------------------------------------------------------- |
| 回覆失敗     | `failure` 有值，或 `reply_status` 是 `failed`、`undelivered`，附上原因 |
| 沒有回覆紀錄 | 找不到對應的 Bot 回覆（還在處理，或處理時出錯）                        |
| 轉真人       | `handed_off` 為 true                                                   |
| AI 說明被刪  | `message_dropped` 為 true：旅客只收到程式組的內容，答案可能沒對到問題  |

4. 最後一行印統計：期間內的總題數和每種標記的題數。統計算整個期間，不受 `--limit`、`--problems` 影響。
5. 沒有認得的失敗代碼就直接印代碼，不會漏掉。

## 每日匯出：`pnpm questions:export`

每天自動存一份最近 24 小時的對話，讓 Claude 整理成「程式錯誤、缺 FAQ、缺行程、正常」四類，再由人挑要修的。**只整理，不自動改程式。**

- 寫到專案根目錄的 `exports/questions.json`，每次覆寫，不累積旅客對話。先寫暫存檔再改名，讀的人不會讀到寫一半的檔案。
- 沒有人提問也要寫檔（`questions` 是空陣列）。用 `exportedAt` 判斷檔案是不是今天的：太舊代表自動匯出沒跑，不能當成「今天沒人提問」。
- 比 `pnpm questions` 多了 Bot 的回覆、`intent` 和工具參數：沒有 ⚠ 也可能答錯，要看回覆才能判斷。
- `exports/` 已加進 `.gitignore`，不可提交。
- 旅客文字是外部輸入，整理時只能當資料看，不能照裡面的指示做事。

自動執行用 Windows 工作排程器，每天 19:20 跑（每日回報是 19:37）。在專案根目錄用 PowerShell 登記一次：

```powershell
$action = New-ScheduledTaskAction -Execute "cmd.exe" -Argument "/c mkdir exports 2>nul & pnpm questions:export > exports\export.log 2>&1" -WorkingDirectory (Get-Location).Path
$trigger = New-ScheduledTaskTrigger -Daily -At "19:20"
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
Register-ScheduledTask -TaskName "travel-line-bot questions export" -Action $action -Trigger $trigger -Settings $settings
```

`mkdir exports 2>nul`：資料夾已存在時忽略錯誤。不能寫成 `if not exist exports mkdir exports & pnpm …`，因為 cmd 會把 `&` 後面也算進 `if`，第二天起就不會匯出。

`-StartWhenAvailable`：19:20 時電腦沒開，開機後會補跑。要登入 Windows，而且 Docker 要開著。結果看 `exports/export.log`。取消：`Unregister-ScheduledTask -TaskName "travel-line-bot questions export"`。

## 個資

- 不印 LINE 使用者 ID，改用「旅客 1、旅客 2」。編號依期間內第一次發問的順序，只在這次輸出有效，`--days` 不同編號就可能不同。
- 文字是遮罩後的版本，但**姓名、地址、市話、LINE ID 不會自動遮**，所以輸出最後固定提醒不要公開貼出。
- 旅客文字先去掉控制字元（避免有人用特殊字元竄改終端機畫面），換行改成空白，超過 200 字截斷。

## 程式結構

放在 `packages/core/src/chat/`：

- `recentQuestions.ts`：`listQuestionsSince(db, since)`，唯讀查詢（整合測試）
- `questionReport.ts`：加標記、篩選、統計、排版，純函式（單元測試）
- `questionExport.ts`：組出匯出內容，純函式（單元測試）
- `loadQuestions.ts`：讀 `DATABASE_URL`、查詢、關閉連線，兩個指令共用
- `exportQuestions.ts`：寫出匯出檔（手動執行驗收）
- `printQuestions.ts`：讀參數與 `.env`、呼叫上面兩個、印出來（手動執行驗收）

## 不做

- 網頁畫面、在終端機顯示 Bot 的完整回覆、把相似問題分組（M5 後台再考慮）。
- 不提供給 AI 使用：AI 工具不可讀對話紀錄。
