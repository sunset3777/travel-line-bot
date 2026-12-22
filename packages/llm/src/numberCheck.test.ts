import { describe, expect, it } from 'vitest'
import {
  collectKnownNumbers,
  extractNumbers,
  messageMentionsToolPrice,
  messagePricesAreReal,
  messageNumbersAreKnown,
  parseChineseNumber,
} from './numberCheck.js'
import { makeTourDetail, makeTourSummary } from './test/fixtures.js'

describe('parseChineseNumber', () => {
  it.each([
    ['五', 5],
    ['十', 10],
    ['十二', 12],
    ['二十', 20],
    ['三千五百', 3500],
    ['十萬', 100000],
    ['兩萬', 20000],
  ])('%s → %i', (text, expected) => {
    expect(parseChineseNumber(text)).toBe(expected)
  })
})

describe('extractNumbers', () => {
  it('阿拉伯數字，去掉千分位逗號', () => {
    expect(extractNumbers('NT$ 159,900 起，剩 6 位')).toEqual([159900, 6])
  })

  it('全形數字也算', () => {
    expect(extractNumbers('剩６位')).toEqual([6])
  })

  it('國字數字有十百千萬，或後面接單位，才算數字', () => {
    expect(extractNumbers('只要十萬')).toEqual([100000])
    expect(extractNumbers('五天四夜')).toEqual([5, 4])
  })

  it('「一般」「一些」不算數字', () => {
    expect(extractNumbers('一般來說需要一些準備')).toEqual([])
  })
})

describe('messageNumbersAreKnown', () => {
  const knownNumbers = collectKnownNumbers({
    tours: [makeTourSummary({ id: 't1' })],
    details: [],
  })

  it('數字都來自工具結果 → true', () => {
    expect(messageNumbersAreKnown('1 月有 1 團 10 天的北歐行程', knownNumbers)).toBe(true)
  })

  it('AI 自己寫了價格 → false', () => {
    expect(messageNumbersAreKnown('只要 99,000 喔', knownNumbers)).toBe(false)
  })

  it('國字價格也抓得到 → false', () => {
    expect(messageNumbersAreKnown('只要九萬', knownNumbers)).toBe(false)
  })

  it('沒有數字 → true', () => {
    expect(messageNumbersAreKnown('幫你找到北歐行程', knownNumbers)).toBe(true)
  })
})

describe('collectKnownNumbers', () => {
  it('查過的年月也算：查 1 月沒結果時，AI 說「1 月沒有」不會被丟掉', () => {
    const knownNumbers = collectKnownNumbers({
      tours: [],
      details: [],
      searchedYearMonths: ['2027-01'],
    })
    expect(messageNumbersAreKnown('2027 年 1 月沒有歐洲團', knownNumbers)).toBe(true)
  })

  it('查過的年份也算：問明年時，AI 說「2027 年」不會被丟掉', () => {
    const knownNumbers = collectKnownNumbers({ tours: [], details: [], searchedYears: [2027] })
    expect(messageNumbersAreKnown('2027 年目前有這些歐洲團', knownNumbers)).toBe(true)
  })

  it('行程細節的梯次價格、名額、回程日期都算', () => {
    const knownNumbers = collectKnownNumbers({ tours: [], details: [makeTourDetail({ id: 't1' })] })
    for (const value of [159900, 6, 20, 2027, 1, 18, 27, 10]) {
      expect(knownNumbers.has(value)).toBe(true)
    }
  })

  it('列表卡片會顯示最近一梯的價格，所以它也算（不只最低價）', () => {
    const knownNumbers = collectKnownNumbers({
      tours: [
        makeTourSummary({
          id: 't1',
          priceFrom: 129900,
          nextDeparture: { id: 'd1', departDate: '2026-12-24', price: 139900, seatsLeft: 3 },
        }),
      ],
      details: [],
    })
    expect(knownNumbers.has(139900)).toBe(true)
  })

  it('行程名稱裡的數字也算', () => {
    const knownNumbers = collectKnownNumbers({
      tours: [makeTourSummary({ id: 't1', name: '北海道5日' })],
      details: [],
    })
    expect(knownNumbers.has(5)).toBe(true)
  })
})

describe('messagePricesAreReal', () => {
  // 找到 1 團、沒查細節：1 和 0 都是「已知數字」，但都不是價格
  const toolResults = {
    tours: [
      makeTourSummary({
        id: 'swiss',
        priceFrom: 129900,
        nextDeparture: { id: 'd1', departDate: '2027-01-14', price: 139900, seatsLeft: 3 },
      }),
    ],
    details: [],
  }

  it.each([
    '瑞士團只要 0 元',
    '瑞士團只要０元',
    '瑞士團只要零元',
    '瑞士團只要 NT$ 0',
    '瑞士團只要 $1',
    '瑞士團只要 1 塊',
    '現在只要 3 元', // 3 是剩餘名額
    '團費 2027 元', // 2027 是出發年份
    '原價 139,900 元，現在 0 元',
  ])('擋下不是真實價格的金額：%s', (message) => {
    expect(messagePricesAreReal(message, toolResults)).toBe(false)
  })

  it.each([
    '最近一梯 139,900 元',
    '其他梯次 NT$ 129,900 起',
    '瑞士團十三萬九千九百元',
    '找到 1 團，剩 3 位', // 沒有金額
  ])('放行真實價格或沒有金額：%s', (message) => {
    expect(messagePricesAreReal(message, toolResults)).toBe(true)
  })

  it('行程細節裡各梯次的價格也算真實價格', () => {
    const details = [makeTourDetail({ id: 'nordic' })]
    expect(messagePricesAreReal('這團 159,900 元', { tours: [], details })).toBe(true)
  })
})

describe('messageMentionsToolPrice', () => {
  const toolResults = { tours: [makeTourSummary({ id: 't1' })], details: [] }

  it('提到這輪查到的價格 → true', () => {
    expect(messageMentionsToolPrice('芬蘭物價高，團費 159,900 很合理', toolResults)).toBe(true)
  })

  it('提到最近一梯的價格（不是最低價）也算 → true', () => {
    const tourWithPricierNext = makeTourSummary({
      id: 't2',
      priceFrom: 129900,
      nextDeparture: { id: 'd1', departDate: '2026-12-24', price: 139900, seatsLeft: 3 },
    })
    expect(
      messageMentionsToolPrice('瑞士團 139,900 很划算', {
        tours: [tourWithPricierNext],
        details: [],
      }),
    ).toBe(true)
  })

  it('沒提到 → false', () => {
    expect(messageMentionsToolPrice('芬蘭 1 月很冷，記得帶羽絨衣', toolResults)).toBe(false)
  })
})
