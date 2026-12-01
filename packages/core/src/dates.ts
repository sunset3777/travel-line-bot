// 日期一律用 'YYYY-MM-DD' 字串，以台北時間計算，避免時區造成差一天

const taipeiDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Taipei',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

export function todayInTaipei(now: Date = new Date()): string {
  return taipeiDate.format(now)
}

// 日期加減（days 可為負數）。用 UTC 計算，不受本機時區影響
// 例：addDays('2026-11-30', 1) → '2026-12-01'；addDays('2026-03-01', -1) → '2026-02-28'
export function addDays(date: string, days: number): string {
  const shiftedDate = new Date(`${date}T00:00:00Z`)
  shiftedDate.setUTCDate(shiftedDate.getUTCDate() + days)
  return shiftedDate.toISOString().slice(0, 10)
}

// 月份格式 'YYYY-MM'：4 位數西元年、月份 01～12（要補 0）。zod 驗證與 monthRange 共用這一份規則
export const MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/

// 月份範圍。month 格式 'YYYY-MM'；回傳 [start, end)，end 是下個月第一天
// 例：monthRange('2026-12') → { start: '2026-12-01', end: '2027-01-01' }
export function monthRange(month: string): { start: string; end: string } {
  const monthMatch = MONTH_PATTERN.exec(month)
  const yearText = monthMatch?.[1]
  const monthText = monthMatch?.[2]
  if (!yearText || !monthText) {
    throw new Error(`月份格式要是 YYYY-MM：${month}`)
  }
  const yearNumber = parseInt(yearText, 10)
  const monthNumber = parseInt(monthText, 10)
  const isDecember = monthNumber === 12
  const nextYear = isDecember ? yearNumber + 1 : yearNumber
  const nextMonth = isDecember ? 1 : monthNumber + 1

  const start = `${yearText}-${monthText}-01`
  const end = `${nextYear}-${String(nextMonth).padStart(2, '0')}-01`

  return { start, end }
}
