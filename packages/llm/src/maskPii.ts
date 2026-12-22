// 個資遮罩：送 Claude、寫 chat_logs、組對話記憶前都先遮（規格 docs/specs/ai-qa.md「個資遮罩」）
// 純函式：同樣的輸入永遠得到同樣的輸出，不碰資料庫、不呼叫 AI

const PLACEHOLDER = {
  phone: '[手機]',
  email: '[Email]',
  taiwanId: '[身分證]',
  passport: '[護照]',
} as const

// 台灣手機：09 開頭共 10 碼，數字之間允許一個空格或 -；前後不能緊貼其他數字（避免遮到更長的數字中間）
const TAIWAN_MOBILE = /(?<!\d)09(?:[ -]?\d){8}(?!\d)/g

// Email：常見寫法即可，不追求完整 RFC
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g

// 身分證：1 英文字母＋9 碼數字，前後不能緊貼英數；格式對了還要通過檢查碼才遮
const TAIWAN_ID_CANDIDATE = /(?<![A-Za-z0-9])[A-Za-z]\d{9}(?![A-Za-z0-9])/g

// 護照：「護照」後面 20 字以內出現的 8～9 碼英數（只遮號碼本身，不遮中間的字）
const PASSPORT = /(護照[\s\S]{0,20}?)(?<![A-Za-z0-9])([A-Za-z0-9]{8,9})(?![A-Za-z0-9])/g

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

type MatchToReplacement = (match: RegExpMatchArray) => { start: number; end: number } | null

/**
 * 在「轉半形後的字串」上比對，但替換「原文」，這樣全形數字也抓得到，
 * 而不是個資的全形字（例如「（ＶＩＰ）」）會原樣保留。
 */
function replaceInOriginal(
  text: string,
  pattern: RegExp,
  placeholder: string,
  pickRange: MatchToReplacement = (match) => ({
    start: match.index ?? 0,
    end: (match.index ?? 0) + match[0].length,
  }),
): string {
  const halfWidth = toHalfWidthSameLength(text)
  let result = ''
  let cursor = 0

  for (const match of halfWidth.matchAll(pattern)) {
    const range = pickRange(match)
    if (range === null) continue
    result += text.slice(cursor, range.start) + placeholder
    cursor = range.end
  }

  return result + text.slice(cursor)
}

/** 把訊息裡的手機、Email、身分證、護照號碼換成佔位符，其他文字原樣保留 */
export function maskPii(text: string): string {
  // 順序：先遮格式最明確的（手機、Email、身分證），最後才用「護照」附近的寬鬆規則
  let masked = replaceInOriginal(text, TAIWAN_MOBILE, PLACEHOLDER.phone)
  masked = replaceInOriginal(masked, EMAIL, PLACEHOLDER.email)
  masked = replaceInOriginal(masked, TAIWAN_ID_CANDIDATE, PLACEHOLDER.taiwanId, (match) =>
    isValidTaiwanId(match[0])
      ? { start: match.index ?? 0, end: (match.index ?? 0) + match[0].length }
      : null,
  )
  masked = replaceInOriginal(masked, PASSPORT, PLACEHOLDER.passport, (match) => {
    const numberStart = (match.index ?? 0) + (match[1]?.length ?? 0)
    return { start: numberStart, end: numberStart + (match[2]?.length ?? 0) }
  })
  return masked
}
