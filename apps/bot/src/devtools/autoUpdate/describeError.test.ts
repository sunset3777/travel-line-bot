import { describe, expect, it } from 'vitest'
import { describeError } from './describeError.js'

describe('describeError', () => {
  it('一般錯誤：印出錯誤訊息', () => {
    expect(describeError(new Error('網路不通'))).toBe('Error: 網路不通')
  })

  it('指令失敗：一起印出 stdout 和 stderr（編譯錯誤寫在 stdout）', () => {
    const commandError = Object.assign(new Error('Command failed: pnpm build'), {
      stdout: 'src/queue.ts(3,7): error TS2322',
      stderr: 'exited (2)',
    })
    expect(describeError(commandError)).toBe(
      'Error: Command failed: pnpm build\nsrc/queue.ts(3,7): error TS2322\nexited (2)',
    )
  })

  it('輸出是空字串：不留空行', () => {
    const commandError = Object.assign(new Error('逾時'), { stdout: '', stderr: '' })
    expect(describeError(commandError)).toBe('Error: 逾時')
  })

  it.each([
    ['字串', '壞掉了', '壞掉了'],
    ['null', null, 'null'],
    ['undefined', undefined, 'undefined'],
  ])('丟出來的是%s：不會再丟一次錯誤', (_name, thrownValue, expected) => {
    expect(describeError(thrownValue)).toBe(expected)
  })
})
