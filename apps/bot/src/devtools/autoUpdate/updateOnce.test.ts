import { describe, expect, it } from 'vitest'
import { updateOnce, type UpdateDependencies } from './updateOnce.js'

const OLD = 'old-commit'
const NEW = 'new-commit'

type FakeOptions = {
  latest?: string
  changedFiles?: string[]
  // 這些步驟（例如 'build new-commit'）會失敗
  failingSteps?: string[]
}

// 假的 git、指令、程序：把做過的步驟依序記下來
function createFakeDependencies(options: FakeOptions = {}) {
  const { latest = NEW, changedFiles = ['apps/bot/src/worker.ts'], failingSteps = [] } = options
  const steps: string[] = []
  let checkedOut = OLD

  const runStep = async (name: string) => {
    const step = `${name} ${checkedOut}`
    steps.push(step)
    if (failingSteps.includes(step)) throw new Error(`${step} 失敗`)
  }

  const deps: UpdateDependencies = {
    fetchLatestCommit: async () => latest,
    listChangedFiles: async () => changedFiles,
    checkout: async (commit) => {
      checkedOut = commit
      steps.push(`checkout ${commit}`)
    },
    install: () => runStep('install'),
    build: () => runStep('build'),
    migrate: () => runStep('migrate'),
    restart: () => runStep('restart'),
    log: () => undefined,
  }
  return { deps, steps }
}

const initialState = { currentCommit: OLD, failedCommit: null }

describe('updateOnce', () => {
  it('版本沒變：不做事', async () => {
    const { deps, steps } = createFakeDependencies({ latest: OLD })
    expect(await updateOnce(initialState, deps)).toEqual(initialState)
    expect(steps).toEqual([])
  })

  it('一般更新：編譯好才重開', async () => {
    const { deps, steps } = createFakeDependencies()
    expect(await updateOnce(initialState, deps)).toEqual({ currentCommit: NEW, failedCommit: null })
    expect(steps).toEqual([`checkout ${NEW}`, `build ${NEW}`, `restart ${NEW}`])
  })

  it('套件和資料表都有改：安裝 → 編譯 → migration → 重開', async () => {
    const { deps, steps } = createFakeDependencies({
      changedFiles: ['pnpm-lock.yaml', 'packages/core/drizzle/0002_new.sql'],
    })
    await updateOnce(initialState, deps)
    expect(steps).toEqual([
      `checkout ${NEW}`,
      `install ${NEW}`,
      `build ${NEW}`,
      `migrate ${NEW}`,
      `restart ${NEW}`,
    ])
  })

  it('只改文件：換版本但不重開', async () => {
    const { deps, steps } = createFakeDependencies({ changedFiles: ['README.md'] })
    expect((await updateOnce(initialState, deps)).currentCommit).toBe(NEW)
    expect(steps).toEqual([`checkout ${NEW}`])
  })

  it('編譯失敗：切回舊版重新編譯，不重開正在跑的程式', async () => {
    const { deps, steps } = createFakeDependencies({ failingSteps: [`build ${NEW}`] })
    expect(await updateOnce(initialState, deps)).toEqual({ currentCommit: OLD, failedCommit: NEW })
    expect(steps).toEqual([`checkout ${NEW}`, `build ${NEW}`, `checkout ${OLD}`, `build ${OLD}`])
  })

  it('安裝失敗：切回舊版也要重新安裝', async () => {
    const { deps, steps } = createFakeDependencies({
      changedFiles: ['pnpm-lock.yaml'],
      failingSteps: [`install ${NEW}`],
    })
    await updateOnce(initialState, deps)
    expect(steps).toEqual([
      `checkout ${NEW}`,
      `install ${NEW}`,
      `checkout ${OLD}`,
      `install ${OLD}`,
      `build ${OLD}`,
    ])
  })

  it('新版啟動失敗：切回舊版並重開', async () => {
    const { deps, steps } = createFakeDependencies({ failingSteps: [`restart ${NEW}`] })
    expect(await updateOnce(initialState, deps)).toEqual({ currentCommit: OLD, failedCommit: NEW })
    expect(steps.slice(-3)).toEqual([`checkout ${OLD}`, `build ${OLD}`, `restart ${OLD}`])
  })

  it('連退回舊版都失敗：不丟錯誤，繼續等下一個版本', async () => {
    const { deps } = createFakeDependencies({ failingSteps: [`build ${NEW}`, `build ${OLD}`] })
    expect(await updateOnce(initialState, deps)).toEqual({ currentCommit: OLD, failedCommit: NEW })
  })

  it('失敗過的版本不再重試', async () => {
    const { deps, steps } = createFakeDependencies()
    const state = { currentCommit: OLD, failedCommit: NEW }
    expect(await updateOnce(state, deps)).toEqual(state)
    expect(steps).toEqual([])
  })

  it('失敗後 main 出現下一版：照常更新，並清掉失敗紀錄', async () => {
    const { deps } = createFakeDependencies({ latest: 'fixed-commit' })
    expect(await updateOnce({ currentCommit: OLD, failedCommit: NEW }, deps)).toEqual({
      currentCommit: 'fixed-commit',
      failedCommit: null,
    })
  })

  it('網路不通：維持原狀，下次再試', async () => {
    const { deps, steps } = createFakeDependencies()
    deps.fetchLatestCommit = async () => {
      throw new Error('網路不通')
    }
    expect(await updateOnce(initialState, deps)).toEqual(initialState)
    expect(steps).toEqual([])
  })
})
