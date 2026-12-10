// 價格與日期的顯示格式。core 的日期都是台北時間的 'YYYY-MM-DD' 字串，這裡只拆字串、不轉時區

const priceFormatter = new Intl.NumberFormat('zh-TW')

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

// 例：formatPrice(89900) → 'NT$ 89,900'
export function formatPrice(price: number): string {
  return `NT$ ${priceFormatter.format(price)}`
}

type DateParts = { year: number; month: number; day: number }

function parseDate(date: string): DateParts {
  const dateMatch = DATE_PATTERN.exec(date)
  const yearText = dateMatch?.[1]
  const monthText = dateMatch?.[2]
  const dayText = dateMatch?.[3]
  if (!yearText || !monthText || !dayText) {
    throw new Error(`日期格式要是 YYYY-MM-DD：${date}`)
  }
  return {
    year: parseInt(yearText, 10),
    month: parseInt(monthText, 10),
    day: parseInt(dayText, 10),
  }
}

// 例：formatYearMonth('2027-01-18') → '2027 年 1 月'
export function formatYearMonth(date: string): string {
  const { year, month } = parseDate(date)
  return `${year} 年 ${month} 月`
}

// 例：formatDate('2027-01-18') → '2027/1/18'
export function formatDate(date: string): string {
  const { year, month, day } = parseDate(date)
  return `${year}/${month}/${day}`
}

// 數字檢查用：一個日期拆成年、月、日三個數字
export function dateNumbers(date: string): number[] {
  const { year, month, day } = parseDate(date)
  return [year, month, day]
}
