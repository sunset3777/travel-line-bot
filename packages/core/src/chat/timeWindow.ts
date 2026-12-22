const MILLISECONDS_PER_HOUR = 60 * 60 * 1000

export function subtractHours(now: Date, hours: number): Date {
  return new Date(now.getTime() - hours * MILLISECONDS_PER_HOUR)
}

export function subtractDays(now: Date, days: number): Date {
  return subtractHours(now, days * 24)
}
