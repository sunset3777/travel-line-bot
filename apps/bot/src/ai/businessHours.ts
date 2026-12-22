// 上班時間：週一至週五 08:30～18:00（台北）。國定假日 M4 再處理
const OPENING_MINUTE = 8 * 60 + 30
const CLOSING_MINUTE = 18 * 60

const taipeiClock = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Taipei',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/** 純函式：只看傳進來的時間，跟伺服器所在時區無關 */
export function isBusinessHours(now: Date): boolean {
  const parts = Object.fromEntries(
    taipeiClock.formatToParts(now).map((part) => [part.type, part.value]),
  )
  if (parts.weekday === 'Sat' || parts.weekday === 'Sun') return false
  const minuteOfDay = Number(parts.hour) * 60 + Number(parts.minute)
  return minuteOfDay >= OPENING_MINUTE && minuteOfDay < CLOSING_MINUTE
}
