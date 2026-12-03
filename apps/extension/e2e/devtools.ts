import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type BrowserContext, expect, type Page } from '@playwright/test'

export type DevToolsTarget = { type: string; url: string; webSocketDebuggerUrl: string }

type DevToolsMessage = {
  id?: number
  method?: string
  params?: { chunk: string }
  error?: { message: string }
}

// Playwright can't open a DevTools session on a service worker, so this goes
// through the debugging port the browser was launched with.
export async function extensionTargets(
  userDataDirectory: string,
  extensionId: string,
): Promise<DevToolsTarget[]> {
  const [port] = readFileSync(join(userDataDirectory, 'DevToolsActivePort'), 'utf8').split('\n')
  const response = await fetch(`http://127.0.0.1:${port}/json/list`)
  const targets = (await response.json()) as DevToolsTarget[]

  return targets.filter((target) => target.url.startsWith(`chrome-extension://${extensionId}/`))
}

// Chrome stops an idle service worker by itself. This stops it now, and leaves session storage as
// it was.
export async function stopServiceWorker(
  context: BrowserContext,
  page: Page,
  { userDataDirectory, extensionId }: { userDataDirectory: string; extensionId: string },
): Promise<void> {
  const session = await context.newCDPSession(page)
  const running = async () =>
    (await extensionTargets(userDataDirectory, extensionId)).some(
      ({ type }) => type === 'service_worker',
    )

  await session.send('ServiceWorker.enable')
  await session.send('ServiceWorker.stopAllWorkers')
  await expect.poll(running).toBe(false)
  await session.detach()
}

// Taking a heap snapshot collects garbage first, so only reachable values remain.
export async function heapSnapshot(target: DevToolsTarget): Promise<string> {
  const socket = new WebSocket(target.webSocketDebuggerUrl)
  const chunks: string[] = []

  await new Promise((resolve, reject) => {
    socket.onopen = resolve
    socket.onerror = reject
  })

  const finished = new Promise<void>((resolve, reject) => {
    socket.onmessage = (event) => {
      const message = JSON.parse(String(event.data)) as DevToolsMessage

      if (message.method === 'HeapProfiler.addHeapSnapshotChunk' && message.params) {
        chunks.push(message.params.chunk)
      }

      if (message.id !== 1) return
      if (message.error) reject(new Error(message.error.message))
      else resolve()
    }
  })

  socket.send(JSON.stringify({ id: 1, method: 'HeapProfiler.takeHeapSnapshot', params: {} }))
  await finished
  socket.close()

  return chunks.join('')
}
