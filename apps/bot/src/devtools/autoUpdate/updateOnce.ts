import { planUpdate } from './planUpdate.js'

export type UpdateState = {
  currentCommit: string
  // 更新失敗的版本：不再重試，等下一個版本
  failedCommit: string | null
}

export type UpdateDependencies = {
  fetchLatestCommit: () => Promise<string>
  listChangedFiles: (fromCommit: string, toCommit: string) => Promise<string[]>
  checkout: (commit: string) => Promise<void>
  install: () => Promise<void>
  build: () => Promise<void>
  migrate: () => Promise<void>
  // 請舊程式收尾、啟動新程式，等到新程式準備好；沒準備好就丟錯誤
  restart: () => Promise<void>
  log: (message: string, error?: unknown) => void
}

/** 檢查一次並更新，回傳更新後的狀態（規格：docs/specs/auto-update.md「行為」） */
export async function updateOnce(
  state: UpdateState,
  deps: UpdateDependencies,
): Promise<UpdateState> {
  const { currentCommit, failedCommit } = state

  let latestCommit: string
  try {
    latestCommit = await deps.fetchLatestCommit()
  } catch (error) {
    deps.log('檢查更新失敗，下次再試', error)
    return state
  }
  if (latestCommit === currentCommit || latestCommit === failedCommit) return state

  deps.log(`發現新版本 ${shortCommit(latestCommit)}，開始更新`)
  const plan = planUpdate(await deps.listChangedFiles(currentCommit, latestCommit))
  let hasStartedRestart = false

  try {
    await deps.checkout(latestCommit)
    if (plan.install) await deps.install()
    if (plan.restart) {
      // 編譯和 migration 都成功才動正在跑的程式
      await deps.build()
      if (plan.migrate) await deps.migrate()
      hasStartedRestart = true
      await deps.restart()
    }
    deps.log(`✅ 已更新到 ${shortCommit(latestCommit)}`)
    return { currentCommit: latestCommit, failedCommit: null }
  } catch (error) {
    deps.log(
      `❌ 更新到 ${shortCommit(latestCommit)} 失敗，退回 ${shortCommit(currentCommit)}`,
      error,
    )
  }

  try {
    await deps.checkout(currentCommit)
    if (plan.install) await deps.install()
    await deps.build()
    if (hasStartedRestart) await deps.restart()
    deps.log(`已退回 ${shortCommit(currentCommit)}，等下一個版本再更新`)
  } catch (error) {
    // 不丟出去：更新程式要活著，下一個版本才有機會修好
    deps.log(`退回 ${shortCommit(currentCommit)} 也失敗，等下一個版本再更新`, error)
  }
  return { currentCommit, failedCommit: latestCommit }
}

function shortCommit(commit: string): string {
  return commit.slice(0, 7)
}
