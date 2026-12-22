import { describe, expect, it } from 'vitest'
import { planUpdate } from './planUpdate.js'

describe('planUpdate', () => {
  it('改程式：只要重開', () => {
    expect(planUpdate(['apps/bot/src/worker.ts'])).toEqual({
      install: false,
      migrate: false,
      restart: true,
    })
  })

  it.each(['pnpm-lock.yaml', 'package.json', 'packages/llm/package.json', 'pnpm-workspace.yaml'])(
    '改 %s：要重新安裝套件並重開',
    (file) => {
      expect(planUpdate([file])).toEqual({ install: true, migrate: false, restart: true })
    },
  )

  it('改 migration：要跑 migration 並重開', () => {
    expect(planUpdate(['packages/core/drizzle/0002_new.sql'])).toEqual({
      install: false,
      migrate: true,
      restart: true,
    })
  })

  it('packages/core/drizzle.config.ts 不是 migration', () => {
    expect(planUpdate(['packages/core/drizzle.config.ts']).migrate).toBe(false)
  })

  it.each([
    'docs/specs/ai-qa.md',
    'README.md',
    'packages/core/README.md',
    '.github/workflows/ci.yml',
  ])('只改 %s：什麼都不用做', (file) => {
    expect(planUpdate([file])).toEqual({ install: false, migrate: false, restart: false })
  })

  it('文件和程式一起改：要重開', () => {
    expect(planUpdate(['README.md', 'packages/core/src/dates.ts']).restart).toBe(true)
  })
})
