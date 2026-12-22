import { fork, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { READY_MESSAGE, SHUTDOWN_MESSAGE } from '../../lifecycle.js'

const READY_TIMEOUT_MS = 20_000
const SHUTDOWN_TIMEOUT_MS = 30_000
const CRASH_RESTART_DELAY_MS = 5_000

export type BotProcess = {
  /** 啟動並等到它回報「準備好了」；逾時或提早結束就丟錯誤 */
  start: () => Promise<void>
  /** 請它收尾並等它結束；逾時才強制結束 */
  stop: () => Promise<void>
}

/** 管理一個 Bot 程序（Webhook 或 Worker）。意外結束時會自動重開 */
export function createBotProcess(options: {
  name: string
  scriptPath: string
  workingDirectory: string
  log: (message: string, error?: unknown) => void
}): BotProcess {
  const { name, scriptPath, workingDirectory, log } = options
  let runningChild: ChildProcess | null = null
  let crashRestartTimer: NodeJS.Timeout | undefined

  function launch(): ChildProcess {
    // fork 會建立 IPC 通道，子程序才能回報準備好、收到收尾通知
    const child = fork(scriptPath, {
      cwd: workingDirectory,
      execArgv: ['--env-file-if-exists=../../.env'],
    })
    runningChild = child
    child.once('exit', (exitCode) => {
      // stop() 會先把 runningChild 清掉，所以還是同一個就代表是意外結束
      if (runningChild !== child) return
      runningChild = null
      log(`${name} 意外結束（代碼 ${exitCode}），${CRASH_RESTART_DELAY_MS / 1000} 秒後重開`)
      crashRestartTimer = setTimeout(launch, CRASH_RESTART_DELAY_MS)
    })
    return child
  }

  return {
    async start() {
      const child = launch()
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`${name} 在 ${READY_TIMEOUT_MS / 1000} 秒內沒有準備好`)),
          READY_TIMEOUT_MS,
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
    },

    async stop() {
      clearTimeout(crashRestartTimer)
      const child = runningChild
      runningChild = null
      if (!child || child.exitCode !== null || child.signalCode !== null) return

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
    },
  }
}
