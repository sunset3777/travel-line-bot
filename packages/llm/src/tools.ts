import type Anthropic from '@anthropic-ai/sdk'
import { tourFilterSchema, type Catalog, type TourDetail, type TourSummary } from '@travel/core'
import { z } from 'zod'
import { resolveMonthCandidates } from './monthRule.js'
import type { ToolResults } from './numberCheck.js'
import { createTourCodes, TOUR_CODE_PATTERN, type TourCodes } from './tourCodes.js'
import { sortByNextDeparture } from './tourOrder.js'

// AI 可以呼叫的三個工具，全部唯讀：request_human 只記下「AI 要求轉真人」，
// 真正改轉真人狀態由 Worker 在回覆通過檢查後做（AI 手上沒有任何寫入能力）
// 參數一律先用 zod 驗證；驗證失敗回錯誤訊息給 AI 讓它重試，不丟例外

// search_tours：沿用 core 的篩選條件，只把 month 換成「1～12 的數字」，年份由月份規則決定
// 地點只留 area 和 place。country、region 不給 AI：一團只記得下一個國家、一個地區，
// AI 又不知道資料庫用什麼詞，實測問「東京」（資料是關東）、「德國」（資料是瑞士）都查到 0 筆
const { area, place, promoOnly } = tourFilterSchema.shape
// year 也拿掉：AI 不能直接填年份，只能用 period 說「今年／明年」，由程式換算（跟月份規則同一個理由）
export const searchToursInputSchema = tourFilterSchema
  .omit({ month: true, year: true, limit: true, country: true, region: true })
  .extend({
    // area 的值跟著 seed 資料寫死；業主新增大區時要一起改（之後可改成從資料庫讀）
    area: area.describe('大區域，只能填：東北亞、東南亞、歐洲、紐澳、郵輪、國內'),
    // 不用 enum 限制：旅客問的地方清單沒有時，要讓 AI 照實填、查到 0 筆，而不是被迫選一個相近的
    place: place.describe(
      '國家、地區、城市或景點，只填一個、最具體的。從系統提示的「地點清單」選，寫法不同、外文、錯字都換成清單上的寫法。清單真的沒有，就填旅客說的地名，不要換成別的地方。「歐洲」「東南亞」這種大區域填 area',
    ),
    month: z.number().int().min(1).max(12).optional(),
    period: z
      .enum(['this_year', 'next_year'])
      .optional()
      .describe(
        '旅客說「今年」填 this_year、「明年」填 next_year；沒提到就不要填。不要自己換算成年份',
      ),
    // 實測「最近打折的行程」：沒有這個條件時 AI 拿 tags: ['打折'] 去查，查到 0 筆就說沒有優惠。
    // 資料只有「是不是優惠」，沒有原價和折扣，所以一併告訴 AI 不要寫折扣
    promoOnly: promoOnly.describe(
      '旅客問打折、特價、優惠、促銷的行程時填 true，不要用 tags 查；沒提到就不要填。結果的 isPromo 是 true 代表優惠行程。系統沒有原價和折扣資料，只能說是優惠行程，不要說打幾折、省多少',
    ),
  })

export const getTourDetailInputSchema = z.strictObject({
  tourId: z.string().regex(TOUR_CODE_PATTERN, '要填行程的 id，例如 T1'),
})

export const requestHumanInputSchema = z.strictObject({ reason: z.string().trim().min(1).max(100) })

export const NOTHING_FOUND_HINT =
  '沒有符合的可報名行程（可能已額滿或沒有出團）。不要換條件重查，直接用 search_tours、tourIds 空陣列回覆旅客目前沒有查到，只能建議換地點或月份，或請專人確認；系統不能用出發地查，不要提議找「某地出發」的行程。不要因此呼叫 request_human。'

// 標籤要完全相同才查得到，但 AI 不知道資料庫有哪些標籤，猜錯就是 0 筆
export const TAGS_IGNORED_HINT =
  '沒有完全符合 tags 的行程，以下是拿掉 tags、只看其他條件的結果。先看名稱和簡介：有旅客要找的團就照常介紹，要細節就用 get_tour_detail 查；都不符合就說明沒有符合這項特色的團，不要說這些團有這項特色。'

export type SearchToursInput = z.output<typeof searchToursInputSchema>

// zod schema → 給 Claude 看的 JSON Schema。用同一份 schema 產生，避免「告訴 AI 的」和「實際檢查的」不一致
function toInputSchema(schema: z.ZodType): Anthropic.Tool.InputSchema {
  // io: 'input' → 描述「AI 要傳進來的樣子」（transform 之前）
  const jsonSchema = z.toJSONSchema(schema, { io: 'input' })
  // $schema 是 JSON Schema 版本標記，Claude 不需要
  delete jsonSchema.$schema
  return { ...jsonSchema, type: 'object' }
}

export const toolDefinitions: Anthropic.Tool[] = [
  {
    name: 'search_tours',
    description:
      '搜尋本社可報名的行程。所有參數都選填，只填旅客有提到的條件。month 只填月份數字 1～12，不要填年份，年份由系統決定；旅客說今年／明年時用 period。結果依年月分組（yearMonth），沒有月份條件時 yearMonth 為 null；有 period 沒有月份時，組上的 year 是系統換算的年份。',
    input_schema: toInputSchema(searchToursInputSchema),
  },
  {
    name: 'get_tour_detail',
    description:
      '查詢單一行程的細節：行程內容、每日行程、可報名梯次（日期、價格、剩餘名額）。tourId 必須是 search_tours 結果或「最近看過的團」裡的 id，例如 T1。',
    input_schema: toInputSchema(getTourDetailInputSchema),
  },
  {
    name: 'request_human',
    description:
      '轉給真人客服。旅客自己的訂單要取消、退費、改資料，付款出問題，條款爭議，需要個人資料，或旅客要求真人時呼叫。取消費用、付款方式這類一般規定請回 FAQ，不用轉真人。intent 用 handoff 前一定要先呼叫這個工具。reason 用一句話說明原因（100 字內）。',
    input_schema: toInputSchema(requestHumanInputSchema),
  },
]

export type ToolDependencies = {
  // 只需要這兩個查詢，測試時用假的 catalog 取代資料庫
  catalog: Pick<Catalog, 'searchTours' | 'getTourDetail'>
  // 台北今天（YYYY-MM-DD），月份規則用
  today: string
  // 寫一筆 search_history（資料表在 PR ④，先用參數注入）
  recordSearch: (filter: SearchToursInput) => Promise<void>
}

export type ToolCallOutcome = {
  // 回給 AI 的 tool_result 內容（JSON 字串或錯誤說明）
  content: string
  isError: boolean
}

export type ToolSession = {
  runTool: (name: string, input: unknown) => Promise<ToolCallOutcome>
  // 這一輪工具查到的所有資料。renderReply、數字檢查、ID 檢查都只看這裡
  toolResults: Required<ToolResults>
  // 行程短編號對照。AI 只看得到短編號，程式其他地方都用資料庫 id
  tourCodes: TourCodes
  // 這一輪真的查過資料庫（參數錯誤、沒查成的不算；查到 0 筆算查過）
  hasSearchedTours: () => boolean
  // AI 呼叫 request_human 時給的原因；沒呼叫是 null
  handoffReason: () => string | null
}

// 一則旅客訊息建立一個 session：同一輪的工具呼叫共用同一份 toolResults
export function createToolSession(dependencies: ToolDependencies): ToolSession {
  const { catalog, today, recordSearch } = dependencies
  const toolResults: Required<ToolResults> = {
    tours: [],
    details: [],
    searchedYearMonths: [],
    searchedYears: [],
  }
  const tourCodes = createTourCodes()
  let requestedHandoffReason: string | null = null
  let hasSearched = false

  // 同一團出現在兩個年月時只留第一筆（今年那筆，也就是較近的梯次）。
  // 顯示的「最近一梯」日期與價格都來自同一筆，彼此一致；AI 若提到另一年的數字會被數字檢查丟掉（偏保守）
  function rememberTours(tours: TourSummary[]): void {
    for (const tour of tours) {
      if (!toolResults.tours.some((known) => known.id === tour.id)) toolResults.tours.push(tour)
    }
  }

  async function searchTours(input: SearchToursInput): Promise<ToolCallOutcome> {
    const { month, period, ...filter } = input
    const periodYear = period === undefined ? undefined : resolvePeriodYear(period, today)

    // 有月份：指定了今年／明年就只查那一年的該月；沒指定才照月份規則猜今年或明年
    let yearMonths: (string | null)[] = [null]
    if (month !== undefined) {
      yearMonths =
        periodYear === undefined
          ? resolveMonthCandidates(month, today)
          : [`${periodYear}-${String(month).padStart(2, '0')}`]
    }
    // 只有 period 沒有月份：查整年
    const yearOnly = month === undefined ? periodYear : undefined

    for (const yearMonth of yearMonths) {
      if (yearMonth !== null) toolResults.searchedYearMonths.push(yearMonth)
    }
    if (yearOnly !== undefined) toolResults.searchedYears.push(yearOnly)

    let groups = await searchByPeriod(filter, yearMonths, yearOnly)
    hasSearched = true
    let hint: string | undefined

    // eval 發現：問「瑞士冰河列車」時 AI 用 tags: ['冰河列車'] 查（資料的標籤是「景觀列車」），
    // 查到 0 筆就說沒有這團。標籤查不到時由程式拿掉標籤再查一次，不靠 AI 猜對
    const { tags, ...filterWithoutTags } = filter
    if (isEveryGroupEmpty(groups) && tags?.length) {
      groups = await searchByPeriod(filterWithoutTags, yearMonths, yearOnly)
      hint = TAGS_IGNORED_HINT
    }
    // 全部查無結果：直接叫 AI 停止重查。eval 發現首爾團額滿查不到時，AI 會一直換條件重查，用完工具輪數
    if (isEveryGroupEmpty(groups)) hint = NOTHING_FOUND_HINT

    await recordSearch(input)
    const content = hint === undefined ? { groups } : { groups, hint }
    return { content: JSON.stringify(content), isError: false }
  }

  // 每個年月（或整年、不限時間）各查一次，查到的行程記進 toolResults
  async function searchByPeriod(
    filter: Omit<SearchToursInput, 'month' | 'period'>,
    yearMonths: (string | null)[],
    yearOnly: number | undefined,
  ): Promise<SearchGroup[]> {
    const groups: SearchGroup[] = []
    for (const yearMonth of yearMonths) {
      const searchFilter =
        yearMonth !== null
          ? { ...filter, month: yearMonth }
          : yearOnly !== undefined
            ? { ...filter, year: yearOnly }
            : filter
      // 先排成旅客會看到的順序再給 AI，AI 說「第一團」時才會跟清單一致
      const tours = sortByNextDeparture(await catalog.searchTours(searchFilter))
      rememberTours(tours)
      // 沒有月份條件時，空結果也回一組（yearMonth: null），讓 AI 知道「查過了、沒有」
      if (tours.length > 0 || yearMonth === null) {
        const group: SearchGroup = {
          yearMonth,
          tours: tours.map((tour) => tourForModel(tour, tourCodes)),
        }
        groups.push(
          yearOnly === undefined ? group : { yearMonth, year: yearOnly, tours: group.tours },
        )
      }
    }

    return groups
  }

  async function getTourDetail(input: { tourId: string }): Promise<ToolCallOutcome> {
    const tourId = tourCodes.idFor(input.tourId)
    const detail = tourId === undefined ? null : await catalog.getTourDetail(tourId)
    if (!detail) return { content: JSON.stringify({ found: false }), isError: false }

    if (!toolResults.details.some((known) => known.id === detail.id)) {
      toolResults.details.push(detail)
    }
    return { content: JSON.stringify(detailForModel(detail, tourCodes)), isError: false }
  }

  // 只記錄，不寫資料庫：這時還不知道最後回覆會不會通過檢查
  async function runRequestHuman({ reason }: { reason: string }): Promise<ToolCallOutcome> {
    requestedHandoffReason = reason
    return { content: JSON.stringify({ handoffRecorded: true }), isError: false }
  }

  async function runTool(name: string, input: unknown): Promise<ToolCallOutcome> {
    switch (name) {
      case 'search_tours':
        return withValidInput(searchToursInputSchema, input, searchTours)
      case 'get_tour_detail':
        return withValidInput(getTourDetailInputSchema, input, getTourDetail)
      case 'request_human':
        return withValidInput(requestHumanInputSchema, input, runRequestHuman)
      default:
        return { content: `沒有這個工具：${name}`, isError: true }
    }
  }

  return {
    runTool,
    toolResults,
    tourCodes,
    hasSearchedTours: () => hasSearched,
    handoffReason: () => requestedHandoffReason,
  }
}

type SearchGroup = {
  yearMonth: string | null
  // 只有 period、沒有月份時才有：系統換算出來的年份
  year?: number
  tours: ReturnType<typeof tourForModel>[]
}

function isEveryGroupEmpty(groups: SearchGroup[]): boolean {
  return groups.every((group) => group.tours.length === 0)
}

// 今年／明年 → 西元年。跟月份規則一樣由程式用「台北今天」算，AI 不碰年份
// 例：今天 2026-12-22，next_year → 2027
export function resolvePeriodYear(period: 'this_year' | 'next_year', today: string): number {
  const currentYear = Number(today.slice(0, 4))
  return period === 'next_year' ? currentYear + 1 : currentYear
}

// 先驗證參數；失敗就把原因回給 AI（不丟例外），通過才執行
async function withValidInput<Schema extends z.ZodType>(
  schema: Schema,
  input: unknown,
  run: (validInput: z.output<Schema>) => Promise<ToolCallOutcome>,
): Promise<ToolCallOutcome> {
  const parsed = schema.safeParse(input)
  if (!parsed.success) {
    return { content: `參數錯誤：${z.prettifyError(parsed.error)}`, isError: true }
  }
  return run(parsed.data)
}

// 給 AI 看的行程欄位：只放判斷需要的，不放圖片網址等雜訊
function tourForModel(tour: TourSummary, tourCodes: TourCodes) {
  return {
    id: tourCodes.codeFor(tour.id),
    name: tour.name,
    area: tour.area,
    country: tour.country,
    region: tour.region,
    destinations: tour.destinations,
    days: tour.days,
    type: tour.type,
    tags: tour.tags,
    summary: tour.summary,
    priceFrom: tour.priceFrom,
    nextDepartDate: tour.nextDeparture.departDate,
    isPromo: tour.isPromo,
    isSample: tour.isSample,
  }
}

function detailForModel(detail: TourDetail, tourCodes: TourCodes) {
  return {
    id: tourCodes.codeFor(detail.id),
    name: detail.name,
    days: detail.days,
    description: detail.description,
    itinerary: detail.itinerary.map((day) => ({ day: day.day, title: day.title })),
    departures: detail.departures.map((departure) => ({
      departDate: departure.departDate,
      price: departure.price,
      seatsLeft: departure.seatsLeft,
    })),
    isPromo: detail.isPromo,
    isSample: detail.isSample,
  }
}
