import { describe, expect, it } from 'vitest'
import { selectCases } from './selectCases.js'

const cases = [{ id: 'place-tokyo' }, { id: 'search-japan' }, { id: 'faq-visa' }]

describe('selectCases：--only 決定要考哪幾題（會花錢，不能選錯）', () => {
  it('沒給 --only → 全部都考', () => {
    expect(selectCases(cases, undefined)).toEqual(cases)
  })

  it.each([
    ['一題', 'search-japan', ['search-japan']],
    ['多題，照考卷順序', 'faq-visa,place-tokyo', ['place-tokyo', 'faq-visa']],
    ['逗號前後有空白', ' place-tokyo , faq-visa ', ['place-tokyo', 'faq-visa']],
  ])('%s', (_, only, expectedIds) => {
    expect(selectCases(cases, only).map((selected) => selected.id)).toEqual(expectedIds)
  })

  it('有不存在的題目 → 丟出錯誤並列出是哪幾題，不會只考其他題', () => {
    expect(() => selectCases(cases, 'place-tokyo,typo-1,typo-2')).toThrow(
      '沒有這些題目：typo-1、typo-2',
    )
  })
})
