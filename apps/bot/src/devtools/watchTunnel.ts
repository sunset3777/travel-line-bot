const MAX_CONSECUTIVE_FAILURES = 3

/**
 * 定期確認 LINE 連得到 Bot，連續失敗 3 次就結束，由呼叫的人決定怎麼處理（換一條新的 Tunnel）。
 * 不是一失敗就換：換 Tunnel 會換網址，中間會漏收訊息，偶爾斷線等它自己恢復比較好。
 */
export async function watchTunnel(options: {
  checkWebhook: () => Promise<boolean>
  waitForNextCheck: () => Promise<void>
}): Promise<void> {
  let consecutiveFailures = 0
  while (consecutiveFailures < MAX_CONSECUTIVE_FAILURES) {
    await options.waitForNextCheck()
    const isReachable = await options.checkWebhook().catch(() => false)
    consecutiveFailures = isReachable ? 0 : consecutiveFailures + 1
  }
}
