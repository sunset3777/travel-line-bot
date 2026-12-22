// Webhook 和 Worker 共用：告訴啟動它的程式「準備好了」，以及收到通知時先收尾再結束。
// 規格：docs/specs/process-lifecycle.md
//
// 為什麼不只用 SIGTERM：Windows 沒有真正的 SIGTERM，kill() 會直接強制結束，來不及回答手上的訊息。
// 所以改用 Node 內建的 IPC（父子程序之間傳訊息）來通知。

export const READY_MESSAGE = 'ready'
export const SHUTDOWN_MESSAGE = 'shutdown'

type EventSource = {
  on: (eventName: string, listener: (payload: unknown) => void) => unknown
}

/** 收到結束通知時執行 shutdown。不管收到幾次、從哪裡來，只執行一次 */
export function onShutdownRequest(shutdown: () => void, source: EventSource = process): void {
  let isShuttingDown = false
  const shutdownOnce = () => {
    if (isShuttingDown) return
    isShuttingDown = true
    shutdown()
  }

  source.on('SIGINT', shutdownOnce)
  source.on('SIGTERM', shutdownOnce)
  source.on('message', (message) => {
    if (message === SHUTDOWN_MESSAGE) shutdownOnce()
  })
  // 啟動它的程式不見了，自己也收尾，避免留下沒人管的 Worker 繼續搶訊息
  source.on('disconnect', shutdownOnce)
}

/** 通知啟動它的程式「準備好了」。單獨執行時沒有 send，就不做事 */
export function reportReady(source: { send?: (message: string) => unknown } = process): void {
  source.send?.(READY_MESSAGE)
}

/** 記住還沒做完的工作，結束程序前可以一起等。做完的會自動移除，不會越積越多 */
export function createPendingWork(): {
  track: (work: Promise<unknown>) => void
  waitForAll: () => Promise<void>
} {
  const pendingWork = new Set<Promise<unknown>>()
  return {
    track(work) {
      const settledWork = work.catch(() => undefined).finally(() => pendingWork.delete(settledWork))
      pendingWork.add(settledWork)
    },
    async waitForAll() {
      await Promise.all(pendingWork)
    },
  }
}
