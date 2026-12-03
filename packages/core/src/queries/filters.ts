import { z } from 'zod'
import { MONTH_PATTERN } from '../dates.js'

// 空字串視為沒填（AI 常會把沒用到的參數傳成 ""）
const optionalText = z
  .string()
  .trim()
  .max(50)
  .transform((v) => (v === '' ? undefined : v))
  .optional()

export const tourFilterSchema = z.strictObject({
  area: optionalText,
  country: optionalText,
  region: optionalText,
  type: optionalText,
  month: z.string().regex(MONTH_PATTERN, '月份格式要是 YYYY-MM').optional(),
  maxPrice: z.number().int().positive().optional(),
  days: z.number().int().min(1).max(60).optional(),
  tags: z.array(z.string().trim().min(1).max(20)).max(10).optional(),
  limit: z.number().int().min(1).max(20).default(10),
})

export type TourFilterInput = z.input<typeof tourFilterSchema>
export type TourFilter = z.output<typeof tourFilterSchema>

export function parseTourFilter(input: unknown): TourFilter {
  const parsed = tourFilterSchema.parse(input)
  // 拿掉值為 undefined 的欄位，讓結果乾淨好比對
  return Object.fromEntries(Object.entries(parsed).filter(([, v]) => v !== undefined)) as TourFilter
}

export const tourIdSchema = z.uuid()
export const dateSchema = z.iso.date()
