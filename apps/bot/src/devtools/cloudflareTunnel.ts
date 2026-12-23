import { spawn } from 'node:child_process'
import type { OpenTunnel } from './openTunnel.js'
import { extractTunnelUrl, isTunnelConnected } from './tunnelUrl.js'

/** 啟動 cloudflared，等到 Tunnel 真正連上才回傳。每次啟動的網址都不同 */
export function openCloudflareTunnel(options: {
  executable: string
  port: number
  onUnexpectedExit: (exitCode: number | null) => void
}): Promise<OpenTunnel> {
  const { executable, port, onUnexpectedExit } = options
  const child = spawn(executable, ['tunnel', '--url', `http://localhost:${port}`])
  // 還沒連上就要結束時也要關掉，不能留下沒人管的 cloudflared
  process.on('exit', () => child.kill())

  return new Promise((resolve, reject) => {
    child.on('error', (error: NodeJS.ErrnoException) => {
      reject(error.code === 'ENOENT' ? new Error(describeMissingExecutable(executable)) : error)
    })
    // cloudflared 自己結束時要通知，不要留下一個沒有 Tunnel 的空殼
    child.on('exit', onUnexpectedExit)

    let tunnelUrl: string | null = null
    const onOutput = (chunk: Buffer) => {
      const text = chunk.toString()
      process.stderr.write(text)
      tunnelUrl ??= extractTunnelUrl(text)
      // 網址出現時 Tunnel 還沒連上，要等 Registered tunnel connection 再設定，不然 LINE 會回 400
      if (tunnelUrl && isTunnelConnected(text)) {
        resolve({
          url: tunnelUrl,
          close: async () => {
            child.off('exit', onUnexpectedExit)
            child.kill()
          },
        })
      }
    }
    child.stdout.on('data', onOutput)
    child.stderr.on('data', onOutput)
  })
}

function describeMissingExecutable(executable: string): string {
  return [
    `找不到 cloudflared（${executable}）。`,
    '- 還沒安裝：winget install --id Cloudflare.cloudflared，裝完重開終端機',
    '- 已安裝但找不到：在 .env 加上 CLOUDFLARED_BIN=cloudflared 的完整路徑',
    '- 或改用 ngrok：在 .env 填 NGROK_AUTHTOKEN，不用另外安裝程式',
  ].join('\n')
}
