// 月份規則：AI 只傳月份數字（1～12），年份由程式決定（規格「月份規則」）
// 原因：AI 常算錯「現在是哪一年」，跨年時尤其容易錯；交給程式就能用固定的「今天」測試

// 回傳要查詢的年月（'YYYY-MM'），最多兩個：今年該月、明年該月
// 今年該月已經整月過去，就只剩明年
// 例：今天 2026-12-10 問 12 月 → ['2026-12', '2027-12']；問 3 月 → ['2027-03']
export function resolveMonthCandidates(month: number, today: string): string[] {
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error(`月份要是 1～12 的整數：${month}`)
  }

  const currentYear = Number(today.slice(0, 4))
  const currentMonth = Number(today.slice(5, 7))
  const toYearMonth = (year: number) => `${year}-${String(month).padStart(2, '0')}`

  const thisYearStillAhead = month >= currentMonth
  const candidates = thisYearStillAhead ? [toYearMonth(currentYear)] : []
  candidates.push(toYearMonth(currentYear + 1))
  return candidates
}
