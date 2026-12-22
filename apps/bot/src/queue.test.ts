import { describe, expect, it, vi } from 'vitest'
import type { AiJob } from './ai/handleAiJob.js'
import { AI_CHAT_QUEUE, enqueueAiJob, type AiChatQueue } from './queue.js'

const job: AiJob = {
  webhookEventId: '01EVENT',
  userId: 'U1',
  text: '有日本團嗎？',
  replyToken: 'token',
  receivedAt: 1766376000000,
}

describe('enqueueAiJob', () => {
  it('jobId 用 webhookEventId（LINE 重送同一事件不會排兩次），不自動重試', async () => {
    const queue = { add: vi.fn<AiChatQueue['add']>(async () => undefined) }
    await enqueueAiJob(queue, job)

    expect(AI_CHAT_QUEUE).toBe('ai-chat')
    expect(queue.add).toHaveBeenCalledWith('ai-question', job, {
      jobId: '01EVENT',
      attempts: 1,
      removeOnComplete: { count: 1000 },
      removeOnFail: { count: 1000 },
    })
  })
})
