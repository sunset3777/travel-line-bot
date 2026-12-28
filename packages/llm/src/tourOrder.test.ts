import { describe, expect, it } from 'vitest'
import { makeTourSummary } from './test/fixtures.js'
import { messageFollowsTourOrder } from './tourOrder.js'

const JAPAN = { area: '東北亞', country: '日本' }

const tokyo = makeTourSummary({
  ...JAPAN,
  id: 'tokyo',
  region: '關東',
  destinations: ['東京', '富士山', '河口湖', '忍野八海', '輕井澤'],
})
const osaka = makeTourSummary({
  ...JAPAN,
  id: 'osaka',
  region: '關西',
  destinations: ['大阪', '京都', '奈良', '神戶'],
})
const hokkaido = makeTourSummary({
  ...JAPAN,
  id: 'hokkaido',
  region: '北海道',
  destinations: ['札幌', '網走', '層雲峽', '阿寒湖', '摩周湖', '屈斜路湖'],
})
const cruise = makeTourSummary({
  ...JAPAN,
  id: 'cruise',
  area: '郵輪',
  region: '沖繩',
  destinations: ['那霸', '石垣島'],
})
const kyushu = makeTourSummary({
  ...JAPAN,
  id: 'kyushu',
  region: '九州',
  destinations: ['福岡', '由布院', '阿蘇', '熊本', '柳川', '太宰府'],
})

// 旅客看到的清單順序（「1月有日本團嗎」，2026-12-25 考題）
const shownTours = [tokyo, osaka, hokkaido, cruise, kyushu]

describe('messageFollowsTourOrder：開頭提到的地方，先後要跟清單一樣', () => {
  // 以下句子都是 2026-12-25 考 30 次時 Claude 真的寫出來的
  it.each([
    '1月有日本團喔！以下是 2027 年 1 月可報名的日本行程，從東京、北海道到九州、沖繩郵輪都有，出發日期與價格請見清單。',
    '2027年1月有5團日本行程，從關東、關西、北海道到九州、沖繩郵輪都有，以下由系統為您列出出發日期與價格供參考。',
    '2027 年 1 月有 5 團日本行程，從關東、關西到北海道、九州、沖繩郵輪都有，請參考下方清單。',
    '找到 2027 年 1 月有 5 團日本行程，從關東、關西、北海道到九州和郵輪都有，依出發日排列如下，價格與日期以系統顯示為準。',
  ])('順序不同（九州寫在郵輪前面）：%s', (message) => {
    expect(messageFollowsTourOrder(message, shownTours)).toBe(false)
  })

  it.each([
    '有的！2027年1月共有 5 團日本行程，涵蓋東京富士山、關西、北海道、沖繩郵輪與九州等地，清單如下。',
    '2027 年 1 月有 5 團日本行程，涵蓋東京富士山、大阪京都、北海道、沖繩郵輪和九州，清單如下，想看哪一團可以告訴我！',
    '有的！1月的日本團共有 5 團，包括富士山、關西、北海道流冰、沖繩郵輪和九州等路線，清單如下，可以挑你喜歡的看看～',
    '明年 1 月有 5 個日本行程可以報名，從東京、關西、北海道、沖繩郵輪到九州都有，清單如下，出發日期與價格以系統顯示為準。',
    '2027 年 1 月有 5 條日本行程可以報名，依出發日排好囉，看看哪一團適合你！',
  ])('順序相同，或沒有列出地方：%s', (message) => {
    expect(messageFollowsTourOrder(message, shownTours)).toBe(true)
  })

  it('「東京都有」裡的「京都」不算提到大阪京都團', () => {
    expect(messageFollowsTourOrder('東京都有團，北海道和關西也有', [tokyo, hokkaido, osaka])).toBe(
      true,
    )
  })

  it('好幾團共用的地方（日本）分不出是哪一團，不比對', () => {
    const korea = makeTourSummary({
      id: 'korea',
      country: '韓國',
      region: '首爾',
      destinations: [],
    })
    expect(messageFollowsTourOrder('日本團和韓國團都有', [korea, tokyo, osaka])).toBe(true)
  })

  it('只提到一團、清單只有一團、沒有團：都算相同', () => {
    expect(messageFollowsTourOrder('九州團最快額滿', shownTours)).toBe(true)
    expect(messageFollowsTourOrder('九州、東京', [kyushu])).toBe(true)
    expect(messageFollowsTourOrder('九州、東京', [])).toBe(true)
  })
})
