import { mkdir, rename, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { describeError } from '../db/describeError.js'
import { loadQuestions } from './loadQuestions.js'
import { buildQuestionExport } from './questionExport.js'
import { subtractDays } from './timeWindow.js'

// pnpm questions:export：匯出最近 24 小時的對話（只讀資料庫）。規格：docs/specs/recent-questions.md「每日匯出」
const exportFolder = fileURLToPath(new URL('../../../../exports/', import.meta.url))
const exportPath = `${exportFolder}questions.json`
const temporaryPath = `${exportPath}.tmp`

try {
  const now = new Date()
  const questionExport = buildQuestionExport(await loadQuestions(subtractDays(now, 1)), now)
  await mkdir(exportFolder, { recursive: true })
  // 先寫暫存檔再改名：讀的人不會讀到寫一半的檔案
  await writeFile(temporaryPath, `${JSON.stringify(questionExport, null, 2)}\n`)
  await rename(temporaryPath, exportPath)
  console.log(`已匯出 ${questionExport.questions.length} 題：${exportPath}`)
} catch (error) {
  console.error(describeError(error))
  process.exitCode = 1
}
