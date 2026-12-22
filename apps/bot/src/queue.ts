import type { JobsOptions } from 'bullmq'
import type { AiJob } from './ai/handleAiJob.js'

// 佇列設定（規格：docs/specs/ai-qa.md「佇列與 Worker」）。Webhook 和 Worker 共用
export const AI_CHAT_QUEUE = 'ai-chat'
const JOB_NAME = 'ai-question'

// 只需要 add，測試時用假的
export type AiChatQueue = {
  add: (name: string, data: AiJob, options: JobsOptions) => Promise<unknown>
}

export async function enqueueAiJob(queue: AiChatQueue, job: AiJob): Promise<void> {
  await queue.add(JOB_NAME, job, {
    // LINE 重送同一事件時 jobId 相同，BullMQ 不會再排一次
    jobId: job.webhookEventId,
    // 不自動重試：重試會重複呼叫 Claude、可能重複回覆
    attempts: 1,
    // 完成的工作只留最近 1000 筆（看 log 用）。真正的去重靠 chat_logs，不靠佇列
    removeOnComplete: { count: 1000 },
    removeOnFail: { count: 1000 },
  })
}
