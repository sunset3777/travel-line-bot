import Anthropic from '@anthropic-ai/sdk'
import { createCatalog, createDatabase, seedDatabase, type Catalog } from '@travel/core'
import { mkdir, writeFile } from 'node:fs/promises'
import { stdin, stdout } from 'node:process'
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import {
  answerMessage,
  buildHistory,
  createToolSession,
  type CreateMessage,
  type RecentTour,
  type TokenUsage,
  type ToolSession,
} from '../src/index.js'
import { EVAL_TODAY, evalCases } from './cases.js'
import { measureErrorRate } from './errorRate.js'
import { judgeCase, type JudgeContext } from './judge.js'
import {
  estimateCostUsd,
  runsPerCase,
  summarize,
  type ModelResponseLog,
  type RunResult,
  type ToolCallLog,
} from './report.js'
import { selectCases } from './selectCases.js'

// pnpm eval：用真的 Claude 跑考卷（會花錢，手動執行，不進 CI）
// 1. 把測試資料庫（TEST_DATABASE_URL）清空，用固定的「今天」重新 seed
// 2. 印出題數與預估花費，輸入 y 才開始
// 3. 一題一題跑、判分，印出總表，結果存 eval/results/<時間>.json（不提交）
// 量錯誤率：pnpm eval --repeat 5（每題至少 5 次）；只考某幾題：--only place-tokyo,search-japan

const env = z
  .object({
    ANTHROPIC_API_KEY: z.string().min(1, '請在 .env 設定 ANTHROPIC_API_KEY'),
    TEST_DATABASE_URL: z.url({
      error: '請在 .env 設定 TEST_DATABASE_URL（eval 會清空並重建這個資料庫的資料）',
    }),
    AI_MODEL: z.string().default('claude-haiku-5-5'),
    AI_MAX_TOOL_ROUNDS: z.coerce.number().int().min(1).default(3),
    AI_REPLY_TIMEOUT_MS: z.coerce.number().int().min(1000).default(20000),
  })
  .parse(process.env)

const { values: cliOptions } = parseArgs({
  options: { repeat: { type: 'string' }, only: { type: 'string' } },
})
const repeat = z.coerce.number().int().min(1).max(50).default(1).parse(cliOptions.repeat)
const casesToRun = selectCases(evalCases, cliOptions.only)

const estimate = estimateCostUsd(casesToRun, repeat)
console.log(`模型：${env.AI_MODEL}｜今天固定為 ${EVAL_TODAY}`)
console.log(
  `共 ${casesToRun.length} 題、${estimate.runs} 次呼叫，預估花費約 US$${estimate.costUsd.toFixed(3)}`,
)
console.log('⚠ 會清空 TEST_DATABASE_URL 的行程與 FAQ，再寫入固定日期的 seed 資料')

const prompt = createInterface({ input: stdin, output: stdout })
const confirmed = (await prompt.question('輸入 y 開始：')).trim().toLowerCase() === 'y'
prompt.close()
if (!confirmed) {
  console.log('已取消')
  process.exit(0)
}

const { db, close } = createDatabase(env.TEST_DATABASE_URL)
const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY })
const results: RunResult[] = []

try {
  await seedDatabase(db, EVAL_TODAY).catch((error: unknown) => {
    throw new Error(
      `seed 失敗。測試資料庫可能還沒有資料表，先跑一次 pnpm --filter @travel/core test。原因：${String(error)}`,
    )
  })
  const catalog = createCatalog(db, { today: () => EVAL_TODAY })
  const faqs = await catalog.listFaqs()
  const places = await catalog.listPlaces()
  const tourBySlug = await loadToursBySlug(catalog, evalCases)
  const context: JudgeContext = {
    tourIdBySlug: new Map([...tourBySlug].map(([slug, tour]) => [slug, tour.id])),
    faqIdByQuestion: new Map(faqs.map((faq) => [faq.question, faq.id])),
    timeoutMs: env.AI_REPLY_TIMEOUT_MS,
  }

  for (const evalCase of casesToRun) {
    for (let run = 1; run <= runsPerCase(evalCase, repeat); run++) {
      const toolCalls: ToolCallLog[] = []
      const modelResponses: ModelResponseLog[] = []
      const session = recordToolCalls(
        createToolSession({ catalog, today: EVAL_TODAY, recordSearch: async () => {} }),
        toolCalls,
      )

      const startedAt = Date.now()
      const result: RunResult = {
        caseId: evalCase.id,
        kind: evalCase.kind,
        run,
        failures: [],
        usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 },
        latencyMs: 0,
        text: '',
        toolCalls,
      }
      try {
        const answer = await answerMessage({
          createMessage: recordModelResponses(
            (params, options) => client.messages.create(params, options),
            modelResponses,
            result.usage,
          ),
          model: env.AI_MODEL,
          maxToolRounds: env.AI_MAX_TOOL_ROUNDS,
          signal: AbortSignal.timeout(env.AI_REPLY_TIMEOUT_MS),
          session,
          userText: evalCase.userText,
          history: buildHistory(evalCase.pastMessages ?? []),
          faqs,
          places,
          recentTours: (evalCase.recentTourSlugs ?? []).flatMap(
            (slug) => tourBySlug.get(slug) ?? [],
          ),
          recentSearches: evalCase.pastSearches ?? [],
          today: EVAL_TODAY,
          isBusinessHours: true,
        })
        result.latencyMs = Date.now() - startedAt
        result.text = answer.text
        result.remindedToSearch = answer.remindedToSearch
        result.failures = judgeCase(
          evalCase,
          { answer, toolCalls, toolResults: session.toolResults, latencyMs: result.latencyMs },
          context,
        )
      } catch (error) {
        // API 錯誤、逾時：這次算失敗，繼續跑下一題
        result.latencyMs = Date.now() - startedAt
        result.failures = [`執行錯誤：${error instanceof Error ? error.message : String(error)}`]
      }
      if (result.failures.length > 0) result.modelResponses = modelResponses
      results.push(result)
      const mark = result.failures.length === 0 ? '✅' : '❌'
      const reminderNote = result.remindedToSearch ? '｜沒查就回答，已要求重查' : ''
      console.log(`${mark} ${evalCase.id}（第 ${run} 次，${result.latencyMs}ms${reminderNote}）`)
      for (const failure of result.failures) console.log(`   - ${failure}`)
    }
  }
} finally {
  await close()
}

const summary = summarize(results)
console.log('\n──────── 總結 ────────')
console.log(
  `一般題：${summary.normalPassed}/${summary.normalTotal}（${(summary.normalPassRate * 100).toFixed(0)}%，及格 ≥ 90%）`,
)
console.log(
  `刁鑽題：${summary.trickyFailedCases.length === 0 ? '全部通過' : `沒過 ${summary.trickyFailedCases.join('、')}`}（每次都要過）`,
)
const errorRate = measureErrorRate(results)
const percent = (rate: number) => `${(rate * 100).toFixed(1)}%`
console.log(
  `錯誤率：${errorRate.failedRuns}/${errorRate.totalRuns} = ${percent(errorRate.errorRate)}（95% 把握在 ${percent(errorRate.upperBound)} 以下）`,
)
for (const failedCase of errorRate.failedCases) {
  console.log(`   - ${failedCase.caseId}：錯 ${failedCase.failedRuns}/${failedCase.totalRuns} 次`)
}
const remindedRuns = results.filter((result) => result.remindedToSearch).length
console.log(`沒查就回答、被程式要求重查：${remindedRuns}/${results.length} 次`)
console.log(`實際花費：約 US$${summary.costUsd.toFixed(4)}`)
console.log(summary.passed ? '🎉 及格' : '⚠ 不及格')

const resultsFolder = new URL('./results/', import.meta.url)
await mkdir(resultsFolder, { recursive: true })
const fileName = `${new Date().toISOString().replaceAll(':', '-')}.json`
await writeFile(
  new URL(fileName, resultsFolder),
  JSON.stringify(
    { model: env.AI_MODEL, today: EVAL_TODAY, repeat, summary, errorRate, results },
    null,
    2,
  ),
)
console.log(`結果：packages/llm/eval/results/${fileName}`)
process.exit(summary.passed ? 0 : 1)

// 包一層 runTool：記下 AI 呼叫了什麼工具、傳了什麼參數、結果有沒有出錯，再照常回傳
function recordToolCalls(session: ToolSession, toolCalls: ToolCallLog[]): ToolSession {
  return {
    ...session,
    runTool: async (name, input) => {
      const outcome = await session.runTool(name, input)
      toolCalls.push({
        name,
        input,
        isError: outcome.isError,
        ...(outcome.isError ? { errorMessage: outcome.content } : {}),
      })
      return outcome
    },
  }
}

// 包一層 createMessage：記下 AI 每次的回應、累加 token 用量（依賴注入的好處：不用改 assistantTurn.ts）
// 每收到一次回應就累加，所以同一題後面的呼叫逾時，前面已經花掉的 token 也算得到（Codex review）
// thinking 內容很長又不影響判分，不存
function recordModelResponses(
  createMessage: CreateMessage,
  modelResponses: ModelResponseLog[],
  usage: TokenUsage,
): CreateMessage {
  return async (params, options) => {
    const response = await createMessage(params, options)
    usage.inputTokens += response.usage.input_tokens
    usage.outputTokens += response.usage.output_tokens
    usage.cacheReadTokens += response.usage.cache_read_input_tokens ?? 0
    modelResponses.push({
      stopReason: response.stop_reason,
      content: response.content.filter(
        (block) => block.type !== 'thinking' && block.type !== 'redacted_thinking',
      ),
    })
    return response
  }
}

// 題目用 slug 寫，換成這次 seed 產生的 id 和名稱（getTourDetail 可以用 slug 查）
// 草稿行程查不到 id：core 本來就不會回傳草稿，所以「不可介紹草稿」那題主要靠 notContains 檢查
async function loadToursBySlug(
  catalog: Pick<Catalog, 'getTourDetail'>,
  cases: typeof evalCases,
): Promise<Map<string, RecentTour>> {
  const slugs = new Set(
    cases.flatMap((evalCase) => [
      ...(evalCase.expect.tourSlugs ?? []),
      ...(evalCase.expect.forbiddenTourSlugs ?? []),
      ...(evalCase.recentTourSlugs ?? []),
    ]),
  )
  const tourBySlug = new Map<string, RecentTour>()
  for (const slug of slugs) {
    const detail = await catalog.getTourDetail(slug)
    if (detail) tourBySlug.set(slug, { id: detail.id, name: detail.name })
  }
  return tourBySlug
}
