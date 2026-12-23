import { describe, expect, it } from 'vitest'
import { createTourCodes } from './tourCodes.js'

describe('createTourCodes', () => {
  it('依出現順序編成 T1、T2；同一團永遠是同一個編號', () => {
    const tourCodes = createTourCodes()

    expect(tourCodes.codeFor('tour-a')).toBe('T1')
    expect(tourCodes.codeFor('tour-b')).toBe('T2')
    expect(tourCodes.codeFor('tour-a')).toBe('T1')
  })

  it('編號換回資料庫 id；沒給過的編號、真正的 id、價格都換不回來', () => {
    const tourCodes = createTourCodes()
    tourCodes.codeFor('tour-a')

    expect(tourCodes.idFor('T1')).toBe('tour-a')
    expect(tourCodes.idFor('T2')).toBeUndefined()
    expect(tourCodes.idFor('tour-a')).toBeUndefined()
    expect(tourCodes.idFor('27900')).toBeUndefined()
  })
})
