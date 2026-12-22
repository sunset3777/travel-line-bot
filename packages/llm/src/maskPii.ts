// 個資遮罩：送 Claude、寫 chat_logs、組對話記憶前都先遮（規格 docs/specs/ai-qa.md「個資遮罩」）
// 純函式：同樣的輸入永遠得到同樣的輸出，不碰資料庫、不呼叫 AI

const PLACEHOLDER = {
  phone: '[手機]',
  email: '[Email]',
  taiwanId: '[身分證]',
  passport: '[護照]',
} as const

// 台灣手機：09 開頭共 10 碼，每兩個數字之間（包括 0 和 9 之間）允許一個空格或 -；
// 前後不能緊貼其他數字（避免遮到更長的數字中間）
const TAIWAN_MOBILE = /(?<!\d)0[ -]?9(?:[ -]?\d){8}(?!\d)/g

// Email：常見寫法即可，不追求完整 RFC
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g

// 身分證：1 英文字母＋9 碼數字，前後不能緊貼英數；格式對了還要通過檢查碼才遮
const TAIWAN_ID_CANDIDATE = /(?<![A-Za-z0-9])[A-Za-z]\d{9}(?![A-Za-z0-9])/g

// 護照：8～9 碼英數，而且它前面 20 字以內有「護照」兩個字（只遮號碼本身）。
// 先找每個候選號碼、再各自往前看，同一個「護照」後面接好幾個號碼也都會遮到
const PASSPORT_CANDIDATE = /(?<![A-Za-z0-9])[A-Za-z0-9]{8,9}(?![A-Za-z0-9])/g
const PASSPORT_KEYWORD = '護照'
const PASSPORT_LOOKBACK_CHARACTERS = 20

// 身分證第一碼英文字母對應的數字（內政部規則，I、O、W、Z 等不照字母順序）
const ID_LETTER_CODES: Record<string, number> = {
  A: 10,
  B: 11,
  C: 12,
  D: 13,
  E: 14,
  F: 15,
  G: 16,
  H: 17,
  I: 34,
  J: 18,
  K: 19,
  L: 20,
  M: 21,
  N: 22,
  O: 35,
  P: 23,
  Q: 24,
  R: 25,
  S: 26,
  T: 27,
  U: 28,
  V: 29,
  W: 32,
  X: 30,
  Y: 31,
  Z: 33,
}

// 後面 9 碼數字的權重；最後一碼是檢查碼，權重 1
const ID_DIGIT_WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 1, 1]

// 第二碼：1、2 是本國人（男、女），8、9 是新式居留證
const ID_SECOND_DIGITS = new Set(['1', '2', '8', '9'])

/** 檢查台灣身分證（含新式居留證）字號的檢查碼 */
export function isValidTaiwanId(candidate: string): boolean {
  const id = candidate.toUpperCase()
  if (!/^[A-Z]\d{9}$/.test(id)) return false
  if (!ID_SECOND_DIGITS.has(id[1] ?? '')) return false

  const letterCode = ID_LETTER_CODES[id[0] ?? '']
  if (letterCode === undefined) return false

  // 字母代碼的十位數 ×1、個位數 ×9，加上 9 碼數字各自乘權重，總和要是 10 的倍數
  const letterSum = Math.floor(letterCode / 10) * 1 + (letterCode % 10) * 9
  const digitSum = id
    .slice(1)
    .split('')
    .reduce((sum, digit, index) => sum + Number(digit) * (ID_DIGIT_WEIGHTS[index] ?? 0), 0)

  return (letterSum + digitSum) % 10 === 0
}

/**
 * 全形英數（Ａ、１、＠、－）轉半形，全形空白轉半形空白。
 * 每個字都是「一個換一個」，長度不變，所以在轉換後的字串找到的位置，可以直接拿回原文用。
 * 不用 normalize('NFKC')：NFKC 會把某些字拆成好幾個字（例如 ㍿），位置就對不上了。
 */
function toHalfWidthSameLength(text: string): string {
  return text.replace(/[\uFF01-\uFF5E\u3000]/g, (character) =>
    character === '\u3000' ? ' ' : String.fromCharCode(character.charCodeAt(0) - 0xfee0),
  )
}

type MaskedRange = { start: number; end: number; placeholder: string }

/** 一種個資規則：用哪個 regex 找、換成什麼、找到的候選要不要遮 */
type PiiRule = {
  pattern: RegExp
  placeholder: string
  shouldMask?: (match: RegExpMatchArray) => boolean
}

/**
 * 規則的優先序：Email 最先（帳號裡可能有像手機、身分證的數字，要整個 Email 一起遮），
 * 再來手機、身分證，最後才是「護照」附近的寬鬆規則。
 * 範圍重疊時，排前面的規則贏。
 */
const PII_RULES: readonly PiiRule[] = [
  { pattern: EMAIL, placeholder: PLACEHOLDER.email },
  { pattern: TAIWAN_MOBILE, placeholder: PLACEHOLDER.phone },
  {
    pattern: TAIWAN_ID_CANDIDATE,
    placeholder: PLACEHOLDER.taiwanId,
    shouldMask: (match) => isValidTaiwanId(match[0]),
  },
  {
    pattern: PASSPORT_CANDIDATE,
    placeholder: PLACEHOLDER.passport,
    shouldMask: (match) => hasPassportKeywordBefore(match),
  },
]

/** 號碼前面 20 字以內（不含號碼本身）有沒有「護照」兩個字 */
function hasPassportKeywordBefore(match: RegExpMatchArray): boolean {
  const start = match.index ?? 0
  const lookbackStart = Math.max(0, start - PASSPORT_LOOKBACK_CHARACTERS - PASSPORT_KEYWORD.length)
  return (match.input ?? '').slice(lookbackStart, start).includes(PASSPORT_KEYWORD)
}

function overlaps(range: MaskedRange, acceptedRanges: readonly MaskedRange[]): boolean {
  return acceptedRanges.some((accepted) => range.start < accepted.end && accepted.start < range.end)
}

/**
 * 把訊息裡的手機、Email、身分證、護照號碼換成佔位符，其他文字原樣保留。
 *
 * 做法分兩步，避免「前一條規則換完，後一條規則的位置和距離就跑掉」：
 * 1. 每條規則都在「原文轉半形」上找，位置和「護照」距離都用原文算；
 *    全形數字也抓得到，而不是個資的全形字（例如「（ＶＩＰ）」）原樣保留
 * 2. 收集完所有範圍後，依起點排序，一次把原文換掉
 */
export function maskPii(text: string): string {
  const halfWidth = toHalfWidthSameLength(text)
  const acceptedRanges: MaskedRange[] = []

  for (const rule of PII_RULES) {
    for (const match of halfWidth.matchAll(rule.pattern)) {
      if (rule.shouldMask && !rule.shouldMask(match)) continue
      const start = match.index ?? 0
      const range = { start, end: start + match[0].length, placeholder: rule.placeholder }
      if (!overlaps(range, acceptedRanges)) acceptedRanges.push(range)
    }
  }

  acceptedRanges.sort((first, second) => first.start - second.start)

  let masked = ''
  let cursor = 0
  for (const range of acceptedRanges) {
    masked += text.slice(cursor, range.start) + range.placeholder
    cursor = range.end
  }
  return masked + text.slice(cursor)
}
