import { describe, expect, it } from 'vitest'
import { buildFaqIdByCode, faqCode } from './faqCodes.js'
import { makeFaq } from './test/fixtures.js'

describe('faqCodes', () => {
  it('依順序編成 F1、F2…，對回資料庫 id', () => {
    const faqIdByCode = buildFaqIdByCode([makeFaq({ id: 'uuid-a' }), makeFaq({ id: 'uuid-b' })])

    expect(faqCode(0)).toBe('F1')
    expect([...faqIdByCode]).toEqual([
      ['F1', 'uuid-a'],
      ['F2', 'uuid-b'],
    ])
  })
})
