import { randomBytes } from 'node:crypto'
import {
  type ClientMessage,
  eventsPath,
  parseServerMessage,
  type ServerMessage,
} from '../src/protocol'

export type Peer = {
  received: ServerMessage[]
  closed: Promise<{ code: number; reason: string }>
  send(message: ClientMessage): void
  waitFor(count: number): Promise<ServerMessage[]>
  close(): void
}

export function randomId(bytes: number): string {
  return randomBytes(bytes).toString('base64url')
}

export async function connect(baseUrl: URL, walletId: string): Promise<Peer> {
  const url = new URL(eventsPath(walletId), baseUrl)

  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'

  const socket = new WebSocket(url)
  const received: ServerMessage[] = []
  const waiters: (() => void)[] = []

  socket.addEventListener('message', (event) => {
    const message = parseServerMessage(String(event.data))

    if (!message) throw new Error(`Unreadable message: ${event.data}`)

    received.push(message)

    for (const waiter of waiters.splice(0)) waiter()
  })

  const closed = new Promise<{ code: number; reason: string }>((resolve) => {
    socket.addEventListener('close', (event) => resolve({ code: event.code, reason: event.reason }))
  })

  await new Promise<void>((resolve, reject) => {
    socket.addEventListener('open', () => resolve())
    socket.addEventListener('error', () => reject(new Error('Could not connect')))
  })

  return {
    received,
    closed,
    send: (message) => socket.send(JSON.stringify(message)),
    close: () => socket.close(),
    waitFor: async (count) => {
      while (received.length < count) {
        await new Promise<void>((resolve) => waiters.push(resolve))
      }

      return received.slice(0, count)
    },
  }
}
