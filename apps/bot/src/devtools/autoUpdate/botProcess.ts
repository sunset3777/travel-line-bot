import { fork, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { READY_MESSAGE, SHUTDOWN_MESSAGE } from '../../lifecycle.js'

const DEFAULT_READY_TIMEOUT_MS = 20_000
const SHUTDOWN_TIMEOUT_MS = 30_000
const DEFAULT_CRASH_RESTART_DELAY_MS = 5_000

export type BotProcess = {
  /** 啟動並等到它回報「準備好了」；逾時或提早結束就丟錯誤，並在背景繼續重試 */
  start: () => Promise<void>
  /** 請它收尾並等它結束；逾時才強制結束 */
  stop: () => Promise<void>
}

/** 管理一個 Bot 程序（Webhook、Worker 或 Tunnel）。意外結束或卡住時會自動重開 */
export function createBotProcess(options: {
  name: string
  scriptPath: string
  workingDirectory: string
  scriptArguments?: string[]
  // 額外的 node 參數，例如用 tsx 直接跑 .ts
  nodeArguments?: string[]
  readyTimeoutMs?: number
  crashRestartDelayMs?: number
  log: (message: string, error?: unknown) => void
}): BotProcess {
  const {
    name,
    scriptPath,
    workingDirectory,
    scriptArguments = [],
    nodeArguments = [],
    readyTimeoutMs = DEFAULT_READY_TIMEOUT_MS,
    crashRestartDelayMs = DEFAULT_CRASH_RESTART_DELAY_MS,
    log,
  } = options
  let runningChild: ChildProcess | null = null
  let crashRestartTimer: NodeJS.Timeout | undefined

  /** 啟動一次，並等它準備好。意外結束、或一直沒準備好，都會排下一次重試 */
  async function launch(): Promise<void> {
    // fork 會建立 IPC 通道，子程序才能回報準備好、收到收尾通知
    const child = fork(scriptPath, scriptArguments, {
      cwd: workingDirectory,
      execArgv: ['--env-file-if-exists=../../.env', ...nodeArguments],
    })
    runningChild = child
    child.once('exit', (exitCode) => {
      // stop() 會先把 runningChild 清掉，所以還是同一個就代表不是我們要它停的
      if (runningChild !== child) return
      runningChild = null
      log(`${name} 結束了（代碼 ${exitCode}），${crashRestartDelayMs / 1000} 秒後重開`)
      crashRestartTimer = setTimeout(() => {
        launch().catch((error: unknown) => log(`${name} 重開失敗`, error))
      }, crashRestartDelayMs)
    })

    try {
      await waitUntilReady(child)
    } catch (error) {
      // 還活著卻沒準備好（例如 cloudflared 一直連不上）：只等它自己結束會永遠卡住，所以主動關掉。
      // 關掉後會走上面的 exit，排下一次重試
      void closeChild(child)
      throw error
    }
  }

  function waitUntilReady(child: ChildProcess): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`${name} 在 ${readyTimeoutMs / 1000} 秒內沒有準備好`)),
        readyTimeoutMs,
      )
      child.on('message', (message) => {
        if (message !== READY_MESSAGE) return
        clearTimeout(timer)
        resolve()
      })
      child.once('exit', (exitCode) => {
        clearTimeout(timer)
        reject(new Error(`${name} 啟動時就結束了（代碼 ${exitCode}）`))
      })
    })
  }

  /** 先請它收尾，逾時才強制結束 */
  async function closeChild(child: ChildProcess): Promise<void> {
    if (child.exitCode !== null || child.signalCode !== null) return

    const exited = once(child, 'exit').then(() => true)
    if (child.connected) child.send(SHUTDOWN_MESSAGE, () => undefined)
    const exitedInTime = await Promise.race([
      exited,
      sleep(SHUTDOWN_TIMEOUT_MS, false, { ref: false }),
    ])
    if (exitedInTime) return

    log(`${name} 超過 ${SHUTDOWN_TIMEOUT_MS / 1000} 秒沒有結束，強制關閉`)
    child.kill('SIGKILL')
    await exited
  }

  return {
    start: launch,
    async stop() {
      clearTimeout(crashRestartTimer)
      const child = runningChild
      runningChild = null
      if (child) await closeChild(child)
    },
  }
}
