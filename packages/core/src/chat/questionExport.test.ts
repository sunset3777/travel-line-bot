import { describe, expect, it } from 'vitest'
import { buildQuestionExport } from './questionExport.js'
import type { RecentQuestion } from './recentQuestions.js'

const EXPORTED_AT = new Date('2026-12-22T11:20:00Z')

const answeredQuestion: RecentQuestion = {
  userId: 'U-secret',
  text: '明年有哪些歐洲團',
  askedAt: new Date('2026-12-22T09:21:00Z'),
  reply: {
    text: '為您找到 1 團',
    replyStatus: 'replied',
    failure: null,
    handedOff: false,
    messageDropped: true,
    intent: 'search_tours',
    toolCalls: [{ name: 'search_tours', input: { area: '歐洲' } }],
  },
}

describe('buildQuestionExport', () => {
  it('包含問題、Bot 回覆、標記和工具參數', () => {
    expect(buildQuestionExport([answeredQuestion], EXPORTED_AT)).toEqual({
      exportedAt: '2026-12-22T11:20:00.000Z',
      questions: [
        {
          traveler: '旅客 1',
          askedAt: '2026-12-22T09:21:00.000Z',
          question: '明年有哪些歐洲團',
          marks: ['AI 說明被刪'],
          botReply: '為您找到 1 團',
          intent: 'search_tours',
          toolCalls: [{ name: 'search_tours', input: { area: '歐洲' } }],
        },
      ],
    })
  })

  it('不輸出 LINE 使用者 ID；同一位旅客編號相同', () => {
    const questionExport = buildQuestionExport(
      [answeredQuestion, { ...answeredQuestion, userId: 'U-other' }, answeredQuestion],
      EXPORTED_AT,
    )
    expect(questionExport.questions.map((question) => question.traveler)).toEqual([
      '旅客 1',
      '旅客 2',
      '旅客 1',
    ])
    expect(JSON.stringify(questionExport)).not.toContain('U-')
  })

  it('沒有回覆的問題：回覆欄位是 null', () => {
    const { questions } = buildQuestionExport([{ ...answeredQuestion, reply: null }], EXPORTED_AT)
    expect(questions).toMatchObject([
      { marks: ['沒有回覆紀錄'], botReply: null, intent: null, toolCalls: null },
    ])
  })

  it('沒有人提問：仍有匯出時間，questions 是空陣列', () => {
    expect(buildQuestionExport([], EXPORTED_AT)).toEqual({
      exportedAt: '2026-12-22T11:20:00.000Z',
      questions: [],
    })
  })
})
