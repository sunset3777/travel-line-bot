// 回覆用的固定文字集中放這裡。正式措辭待業主確認，改字只改這個檔案

// 免責文字 A：一般旅遊常識，每則都加
export const DISCLAIMER_GENERAL =
  '以上為 AI 整理的一般資訊，僅供參考，可能不是最新內容。簽證、入境、天氣、匯率等請以官方公告為準，本社不負相關責任。'

// 免責文字 B：介紹行程、行程細節的結尾
export const DISCLAIMER_PRICE = '價格與名額以報名時為準。'

// 加好友時的兩則訊息：先說怎麼用，再說試用須知
export const WELCOME_TEXT = '歡迎加入！可以直接打字問我行程或旅遊問題，例如「1 月有日本團嗎？」。'

// 免責文字 C：試用須知。旅客開始打字前要先知道的事；換成真實行程、開放報名時要改寫
export const TRIAL_NOTICE = [
  '使用前請先看一下：',
  '・目前是試用版，行程、價格和名額都是範例，不能真的報名。',
  '・回覆由 AI 產生，可能會有錯，內容僅供參考。',
  '・對話會保存，並用 AI 分析來改善回答。請不要輸入姓名、電話、身分證或護照號碼等個人資料。',
].join('\n')

export const OFF_TOPIC_TEXT =
  '我是旅行社的行程小幫手，只能回答行程和報名相關問題喔，其他問題可以輸入『真人客服』。'

export const HANDOFF_IN_BUSINESS_HOURS = '已幫您轉給專人，請稍候。'
export const HANDOFF_AFTER_HOURS = '我們會在下個工作日 08:30 後回覆您。'

export const CLARIFY_PROMPT = '請問您指的是哪一團？請回覆數字：'
export const CLARIFY_WITHOUT_RECENT_TOURS = '請問您指的是哪一團？可以告訴我行程名稱嗎？'

// 搜尋結果超過顯示上限時，接在團卡後面
export function moreToursHint(hiddenCount: number): string {
  return `還有 ${hiddenCount} 團沒列出，告訴我想去的地區或預算，我幫您縮小範圍。`
}

export const NO_TOURS_FOUND = '目前沒有符合條件的行程，可以換個月份或地區試試看。'

// AI 回覆格式錯、或內容檢查沒過時，改送這段
export const FALLBACK_TEXT = '這個問題建議由專人確認，請輸入『真人客服』。'

export const SAMPLE_DATA_LABEL = '（範例資料）'
export const SAMPLE_CONTENT_LABEL = '（範例內容）'

// 每人每天的 AI 回覆次數用完時
export const DAILY_LIMIT_TEXT = '今天的線上詢問次數已達上限，可輸入『真人客服』或明天再試。'

// Claude API 出錯、逾時或系統錯誤，還沒回覆旅客時
export const BUSY_TEXT = '系統忙碌中，請稍後再試。'
