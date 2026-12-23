import { z } from 'zod'
import { departureStatuses, tourStatuses } from '../db/schema.js'

// seed 資料的格式檢查：跟資料表的限制一致，寫錯會在 seed 前就報錯

const seedDepartureSchema = z
  .object({
    // 從執行 seed 那天往後幾天出發，讓 Demo 時資料不會過期
    departInDays: z.number().int().min(1),
    price: z.number().int().positive(),
    totalSeats: z.number().int().min(0),
    seatsLeft: z.number().int().min(0),
    status: z.enum(departureStatuses).default('open'),
  })
  .refine((d) => d.seatsLeft <= d.totalSeats, '剩餘名額不可大於總名額')

const seedDaySchema = z.object({
  title: z.string().min(1),
  spots: z.array(z.string().min(1)),
  meals: z.string(),
  hotel: z.string(),
})

export const seedTourSchema = z
  .object({
    slug: z.string().regex(/^[a-z0-9-]+$/, 'slug 只能用小寫英文、數字、減號'),
    name: z.string().min(1),
    area: z.string().min(1),
    country: z.string().min(1),
    region: z.string().min(1),
    destinations: z.array(z.string().min(1)).default([]),
    // 只給 findDestinationProblems 核對用，不寫進資料庫
    titlesWithoutPlace: z.array(z.string().min(1)).default([]),
    days: z.number().int().min(1),
    type: z.string().min(1),
    tags: z.array(z.string().min(1)),
    summary: z.string().min(1).max(60),
    description: z.string().min(1),
    officialUrl: z.url().nullable(),
    isHot: z.boolean().default(false),
    isPromo: z.boolean().default(false),
    status: z.enum(tourStatuses).default('published'),
    itinerary: z.array(seedDaySchema),
    departures: z.array(seedDepartureSchema),
  })
  .refine((t) => t.itinerary.length === t.days, '每日行程的天數要等於 days')

export type SeedTour = z.input<typeof seedTourSchema>

export const seedFaqSchema = z.object({
  category: z.string().min(1),
  question: z.string().min(1),
  answer: z.string().min(1),
})

export type SeedFaq = z.input<typeof seedFaqSchema>
