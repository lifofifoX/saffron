import type { Page, WebSocketRoute } from '@playwright/test'
import {
  authorSecretBytes,
  eventsPath,
  keepAlive,
  parseClientMessage,
  type ServerMessage,
  walletAuthor,
} from '../../relay/src/protocol'

// The relay as it answers for a wallet that was deleted: empty, and claimed afresh by the first
// join, with a new secret for its authors. The page's other wallets still reach the real relay.
export async function emptyWalletFor(page: Page, walletId: string): Promise<void> {
  const joined = new Set<WebSocketRoute>()
  const secret = crypto.getRandomValues(new Uint8Array(authorSecretBytes))
  let sequence = 0

  await page.routeWebSocket(
    (url) => url.pathname === eventsPath(walletId),
    (socket) => {
      let author: string | null = null

      socket.onMessage((data) => {
        if (data === keepAlive.request) return socket.send(keepAlive.response)

        const message = parseClientMessage(String(data))

        if (message?.type === 'join') {
          author = walletAuthor(secret, message.account)
          joined.add(socket)
          return send(socket, { type: 'ready', author })
        }

        if (message?.type !== 'post' || author === null) throw new Error(`Unexpected: ${data}`)

        sequence += 1

        for (const peer of joined) {
          send(peer, { type: 'message', sequence, author, body: message.body })
        }
      })
      socket.onClose(() => joined.delete(socket))
    },
  )
}

function send(socket: WebSocketRoute, message: ServerMessage): void {
  socket.send(JSON.stringify(message))
}
