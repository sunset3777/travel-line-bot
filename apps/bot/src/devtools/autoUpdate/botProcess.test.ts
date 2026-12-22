import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBotProcess, type BotProcess } from './botProcess.js'

// 這裡啟動真的子程序（小腳本），因為要確認的就是程序真的有被關掉、重開

let folder: string
let botProcess: BotProcess | undefined

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'bot-process-'))
})

afterEach(async () => {
  await botProcess?.stop()
  botProcess = undefined
  await rm(folder, { recursive: true, force: true })
})

/** 每次啟動都在 launches.txt 加一行 PID，再執行 body */
async function createFakeBot(body: string): Promise<BotProcess> {
  const script = `
    import { appendFileSync } from 'node:fs'
    appendFileSync('launches.txt', process.pid + '\\n')
    process.on('message', (message) => { if (message === 'shutdown') process.exit(0) })
    ${body}
  `
  await writeFile(join(folder, 'fakeBot.mjs'), script)
  botProcess = createBotProcess({
    name: '假程式',
    scriptPath: join(folder, 'fakeBot.mjs'),
    workingDirectory: folder,
    readyTimeoutMs: 500,
    crashRestartDelayMs: 50,
    log: () => undefined,
  })
  return botProcess
}

async function readLaunchedPids(): Promise<number[]> {
  const content = await readFile(join(folder, 'launches.txt'), 'utf8')
  return content.trim().split('\n').map(Number)
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe('createBotProcess', () => {
  it('回報準備好就算啟動成功，stop 之後不會再重開', async () => {
    const fakeBot = await createFakeBot(`process.send('ready')`)
    await fakeBot.start()
    await fakeBot.stop()

    const [pid] = await readLaunchedPids()
    expect(isRunning(pid!)).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(await readLaunchedPids()).toHaveLength(1)
  })

  it('卡住沒有準備好：關掉它，並一直重試', async () => {
    const fakeBot = await createFakeBot('')
    await expect(fakeBot.start()).rejects.toThrow('沒有準備好')

    // 第 3 次啟動代表「重試後又卡住」也有被發現
    await vi.waitFor(async () => expect((await readLaunchedPids()).length).toBeGreaterThan(2), {
      timeout: 5_000,
    })
    const [firstPid] = await readLaunchedPids()
    expect(isRunning(firstPid!)).toBe(false)
  })

  it('意外結束：自動重開', async () => {
    const fakeBot = await createFakeBot(
      `process.send('ready'); setTimeout(() => process.exit(1), 50)`,
    )
    await fakeBot.start()
    await vi.waitFor(async () => expect((await readLaunchedPids()).length).toBeGreaterThan(1), {
      timeout: 5_000,
    })
  })
})
