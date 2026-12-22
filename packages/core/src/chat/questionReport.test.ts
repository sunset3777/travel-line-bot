import { describe, expect, it } from 'vitest'
import { formatQuestionReport, parseReportOptions } from './questionReport.js'
import type { RecentQuestion } from './recentQuestions.js'

const DEFAULT_OPTIONS = { days: 7, limit: 50, problems: false }

function question(
  text: string,
  reply: Partial<NonNullable<RecentQuestion['reply']>> | null = {},
  overrides: Partial<RecentQuestion> = {},
): RecentQuestion {
  return {
    userId: 'U-first',
    text,
    askedAt: new Date('2026-12-22T09:21:00Z'),
    reply: reply && {
      text: '回覆',
      intent: null,
      toolCalls: null,
      replyStatus: 'replied',
      failure: null,
      handedOff: false,
      messageDropped: false,
      ...reply,
    },
    ...overrides,
  }
}

describe('formatQuestionReport', () => {
  it('印出台北時間、旅客編號和問題；正常回覆沒有標記', () => {
    const report = formatQuestionReport([question('有日本團嗎')], DEFAULT_OPTIONS)
    expect(report).toContain('12/22 17:21  旅客 1  有日本團嗎')
    expect(report).not.toContain('⚠')
  })

  it('台北午夜印 00 點，不是 24 點', () => {
    const askedAt = new Date('2026-12-21T16:05:00Z')
    const report = formatQuestionReport([question('晚安', {}, { askedAt })], DEFAULT_OPTIONS)
    expect(report).toContain('12/22 00:05')
  })

  it.each([
    [{ failure: 'timeout' }, '回覆失敗：超過時間沒回答'],
    [{ failure: 'brand_new_code' }, '回覆失敗：brand_new_code'],
    [{ replyStatus: 'undelivered' as const }, '回覆失敗：沒有送到旅客手上'],
    [{ replyStatus: 'failed' as const }, '回覆失敗：LINE 傳送出錯'],
    [
      { failure: 'timeout', replyStatus: 'failed' as const },
      '回覆失敗：超過時間沒回答、LINE 傳送出錯',
    ],
    [{ handedOff: true }, '轉真人'],
    [{ messageDropped: true }, 'AI 說明被刪'],
    [null, '沒有回覆紀錄'],
  ])('回覆 %o 標成「%s」', (reply, expectedLabel) => {
    const report = formatQuestionReport([question('問題', reply)], DEFAULT_OPTIONS)
    expect(report).toContain(`⚠ ${expectedLabel}`)
  })

  it('改用 Push 送達不算失敗', () => {
    const report = formatQuestionReport(
      [question('問題', { replyStatus: 'pushed' })],
      DEFAULT_OPTIONS,
    )
    expect(report).not.toContain('⚠')
  })

  it('一題可以同時有多個標記', () => {
    const report = formatQuestionReport(
      [question('我要退費', { handedOff: true, replyStatus: 'undelivered' })],
      DEFAULT_OPTIONS,
    )
    expect(report).toContain('⚠ 回覆失敗：沒有送到旅客手上｜轉真人')
  })

  it('不印 LINE 使用者 ID；同一位旅客編號相同', () => {
    const report = formatQuestionReport(
      [question('甲問'), question('乙問', {}, { userId: 'U-second' }), question('甲再問')],
      DEFAULT_OPTIONS,
    )
    expect(report).toContain('旅客 1  甲問')
    expect(report).toContain('旅客 2  乙問')
    expect(report).toContain('旅客 1  甲再問')
    expect(report).not.toContain('U-')
  })

  it('超過 limit 時留最新的，統計仍算全部', () => {
    const report = formatQuestionReport(
      [question('最舊', { handedOff: true }), question('中間'), question('最新')],
      { ...DEFAULT_OPTIONS, limit: 2 },
    )
    expect(report).not.toContain('最舊')
    expect(report.indexOf('中間')).toBeLessThan(report.indexOf('最新'))
    expect(report).toContain('最近 7 天共 3 題（列出 2 題）')
    expect(report).toContain('轉真人 1')
  })

  it('problems：先篩選再套用 limit，旅客編號不變', () => {
    const report = formatQuestionReport(
      [
        question('正常的'),
        question('有問題的', { failure: 'timeout' }, { userId: 'U-second' }),
        question('後來正常的'),
      ],
      { ...DEFAULT_OPTIONS, limit: 1, problems: true },
    )
    expect(report).toContain('旅客 2  有問題的')
    expect(report).not.toContain('正常的')
  })

  it('去掉控制字元、換行改空白，避免竄改終端機畫面', () => {
    const report = formatQuestionReport(
      [question('第一行\n第二行\u001b[2J\u202e結尾')],
      DEFAULT_OPTIONS,
    )
    expect(report).toContain('第一行 第二行 [2J 結尾')
  })

  it('太長的問題截斷，不會切壞表情符號', () => {
    const report = formatQuestionReport([question('😀'.repeat(201))], DEFAULT_OPTIONS)
    expect(report).toContain(`${'😀'.repeat(200)}…（共 201 字）`)
  })

  it('沒有問題時說明清楚', () => {
    expect(formatQuestionReport([], DEFAULT_OPTIONS)).toBe('最近 7 天沒有旅客提問。')
  })

  it('有問題但都正常時，--problems 說明沒有要處理的', () => {
    const report = formatQuestionReport([question('正常')], { ...DEFAULT_OPTIONS, problems: true })
    expect(report).toContain('沒有需要注意的問題')
    expect(report).toContain('最近 7 天共 1 題（列出 0 題）')
  })
})

describe('parseReportOptions', () => {
  it('沒給參數就用預設值', () => {
    expect(parseReportOptions([])).toEqual(DEFAULT_OPTIONS)
  })

  it('讀取參數', () => {
    expect(parseReportOptions(['--days', '1', '--limit=20', '--problems'])).toEqual({
      days: 1,
      limit: 20,
      problems: true,
    })
  })

  it.each([
    ['--days', '0'],
    ['--days', '181'],
    ['--days', '1.5'],
    ['--days', ''],
    ['--limit', 'abc'],
    ['--limit', '501'],
  ])('%s %s 不合格', (option, value) => {
    expect(() => parseReportOptions([option, value])).toThrow(option)
  })

  it('打錯參數名稱會報錯，不會默默忽略', () => {
    expect(() => parseReportOptions(['--problem'])).toThrow()
  })
})
