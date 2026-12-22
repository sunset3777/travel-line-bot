import { HTTPFetchError } from '@line/bot-sdk'
import { describe, expect, it, vi } from 'vitest'
import { createLineMessaging, type LineClient } from './lineMessaging.js'

function lineError(status: number, body: string) {
  return new HTTPFetchError('LINE API 錯誤', {
    status,
    statusText: 'Bad Request',
    headers: new Headers(),
    body,
  })
}

function createClient() {
  return {
    replyMessage: vi.fn<LineClient['replyMessage']>(async () => ({ sentMessages: [] })),
    pushMessage: vi.fn<LineClient['pushMessage']>(async () => ({ sentMessages: [] })),
    showLoadingAnimation: vi.fn<LineClient['showLoadingAnimation']>(async () => ({})),
  }
}

describe('createLineMessaging', () => {
  it('Reply 成功回 sent', async () => {
    const client = createClient()
    const line = createLineMessaging(client)

    await expect(line.reply('token-1', '您好')).resolves.toBe('sent')
    expect(client.replyMessage).toHaveBeenCalledWith({
      replyToken: 'token-1',
      messages: [{ type: 'text', text: '您好' }],
    })
  })

  it('LINE 回 Invalid reply token：回 expired（讓 Worker 決定要不要 Push）', async () => {
    const client = createClient()
    client.replyMessage.mockRejectedValue(lineError(400, '{"message":"Invalid reply token"}'))

    await expect(createLineMessaging(client).reply('token-1', '您好')).resolves.toBe('expired')
  })

  it('其他錯誤照樣丟出（不確定旅客有沒有收到，不能當成失效）', async () => {
    const client = createClient()
    client.replyMessage.mockRejectedValue(lineError(500, '{"message":"Internal error"}'))

    await expect(createLineMessaging(client).reply('token-1', '您好')).rejects.toThrow()
  })

  it('Push 送文字給指定使用者', async () => {
    const client = createClient()
    await createLineMessaging(client).push('U1', '您好')

    expect(client.pushMessage).toHaveBeenCalledWith({
      to: 'U1',
      messages: [{ type: 'text', text: '您好' }],
    })
  })

  it('輸入中動畫：顯示 20 秒（對齊總時限）', async () => {
    const client = createClient()
    await createLineMessaging(client).showLoading('U1')

    expect(client.showLoadingAnimation).toHaveBeenCalledWith({ chatId: 'U1', loadingSeconds: 20 })
  })
})
