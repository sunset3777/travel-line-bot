// pnpm live：啟動 Webhook、Worker 與 Tunnel，並在 main 有新版本時自動更新。
// 規格：docs/specs/auto-update.md
import { exec } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import { onShutdownRequest } from '../../lifecycle.js'
import { createBotProcess } from './botProcess.js'
import { updateOnce, type UpdateState } from './updateOnce.js'

const CHECK_INTERVAL_MS = 2 * 60_000
const COMMAND_TIMEOUT_MS = 10 * 60_000

const repositoryRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const botDirectory = fileURLToPath(new URL('../../../', import.meta.url))
const execCommand = promisify(exec)

function log(message: string, error?: unknown): void {
  const time = new Date().toLocaleTimeString('zh-TW', { hour12: false })
  console.log(`[自動更新 ${time}] ${message}`)
  if (error) console.error(describeError(error))
}

// 編譯錯誤寫在 stdout，只印 error.message 會看不到原因
function describeError(error: unknown): string {
  const { stdout = '', stderr = '' } = error as { stdout?: string; stderr?: string }
  return [String(error), stdout, stderr].filter(Boolean).join('\n')
}

// 用 exec（經過 shell）是因為 Windows 的 pnpm 是 .cmd 檔，不能直接執行。
// 指令都是寫死的字串加上 git 自己回傳的 commit，沒有外部輸入
async function run(command: string): Promise<string> {
  const { stdout } = await execCommand(command, {
    cwd: repositoryRoot,
    timeout: COMMAND_TIMEOUT_MS,
    maxBuffer: 50 * 1024 * 1024,
    // 沒有人在電腦前：git 不要跳出來問帳號密碼，pnpm 不要問問題
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', CI: 'true' },
  })
  return stdout.trim()
}

/** 避免在開發資料夾誤跑：自動切換版本會動到正在改的檔案 */
async function assertDedicatedFolder(): Promise<void> {
  const branchName = await run('git branch --show-current')
  if (branchName !== '') {
    throw new Error(
      `這個資料夾在分支 ${branchName} 上，看起來是開發用的。請照 docs/specs/auto-update.md 建立獨立資料夾再執行`,
    )
  }
  const uncommittedFiles = await run('git status --porcelain')
  if (uncommittedFiles !== '') {
    throw new Error(`這個資料夾有未提交的修改，請先處理：\n${uncommittedFiles}`)
  }
}

try {
  await assertDedicatedFolder()
} catch (error) {
  console.error(`❌ ${(error as Error).message}`)
  process.exit(1)
}

const botProcesses = [
  createBotProcess({
    name: 'Webhook',
    scriptPath: 'dist/server.js',
    workingDirectory: botDirectory,
    log,
  }),
  createBotProcess({
    name: 'Worker',
    scriptPath: 'dist/worker.js',
    workingDirectory: botDirectory,
    log,
  }),
]
// Tunnel 不跟著更新重開：重開會換網址，中間會漏收訊息
const tunnelProcess = createBotProcess({
  name: 'Tunnel',
  scriptPath: 'src/devtools/tunnel.ts',
  scriptArguments: ['--exit-when-broken'],
  workingDirectory: botDirectory,
  // devtools 不編譯進 dist，所以用 tsx 直接跑
  nodeArguments: ['--import', 'tsx'],
  // 新網址的 DNS 要一段時間才生效，還會重試
  readyTimeoutMs: 90_000,
  // 太常申請新的快速 Tunnel 會被 Cloudflare 擋
  crashRestartDelayMs: 60_000,
  log,
})
const stopAll = () =>
  Promise.all([...botProcesses, tunnelProcess].map((botProcess) => botProcess.stop()))
const startAll = () => Promise.all(botProcesses.map((botProcess) => botProcess.start()))

// 各自重開，不互相等：Worker 收尾最多要 30 秒，Webhook 不能跟著停那麼久，不然會漏收訊息。
// 用 allSettled 等兩個都有結果再丟錯誤，否則退回舊版時會跟還沒做完的重開撞在一起
async function restartAll(): Promise<void> {
  const results = await Promise.allSettled(
    botProcesses.map(async (botProcess) => {
      await botProcess.stop()
      await botProcess.start()
    }),
  )
  const failure = results.find((result) => result.status === 'rejected')
  if (failure) throw failure.reason
}

onShutdownRequest(() => {
  log('關閉中，等手上的訊息回答完…')
  void stopAll().then(() => process.exit(0))
})

let state: UpdateState = {
  currentCommit: await run('git rev-parse HEAD'),
  failedCommit: null,
}
await startAll().catch((error: unknown) => log('啟動失敗，會持續重試', error))
// 等 Webhook 啟動後才開 Tunnel（LINE 會馬上打 /webhook 驗證）；不等它完成，更新檢查照常進行
void tunnelProcess.start().catch((error: unknown) => log('Tunnel 還沒準備好，會持續重試', error))
log(`目前版本 ${state.currentCommit.slice(0, 7)}，每 ${CHECK_INTERVAL_MS / 60_000} 分鐘檢查一次`)

while (true) {
  state = await updateOnce(state, {
    fetchLatestCommit: async () => {
      await run('git fetch --quiet origin main')
      return run('git rev-parse origin/main')
    },
    listChangedFiles: async (fromCommit, toCommit) =>
      (await run(`git diff --name-only ${fromCommit} ${toCommit}`)).split('\n').filter(Boolean),
    checkout: async (commit) => {
      await run(`git checkout --quiet --detach ${commit}`)
    },
    install: async () => {
      await run('pnpm install --frozen-lockfile')
    },
    build: async () => {
      await run('pnpm turbo run build --filter=@travel/bot')
    },
    migrate: async () => {
      await run('pnpm db:migrate')
    },
    restart: restartAll,
    log,
  })
  await sleep(CHECK_INTERVAL_MS)
}
