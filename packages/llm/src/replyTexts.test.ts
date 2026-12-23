import { describe, expect, it } from 'vitest'
import { TRIAL_NOTICE } from './replyTexts.js'

// 旅客開始打字前一定要知道的事。之後改措辭時，漏掉任何一項測試就會失敗
describe('TRIAL_NOTICE', () => {
  it.each([
    { fact: '由 AI 回覆', keyword: 'AI 產生' },
    { fact: '行程是範例', keyword: '範例' },
    { fact: '不能真的報名', keyword: '不能真的報名' },
    { fact: '對話會保存', keyword: '對話會保存' },
    { fact: '對話會用 AI 分析', keyword: 'AI 分析' },
    { fact: '不要輸入個資', keyword: '請不要輸入' },
  ])('有說明：$fact', ({ keyword }) => {
    expect(TRIAL_NOTICE).toContain(keyword)
  })
})
