import {
  type ClientMessage,
  eventsUrl,
  keepAlive,
  parseServerMessage,
  signInAgainMessage,
} from '@saffron/relay/protocol'
import { endSession, type PortalSession } from '../account/session'
import { relayOrigin } from '../config'
import { textOf } from '../error-text'
import { unreachableRelayMessage, unreadableRelayMessage } from '../relay-messages'
import { parseWalletEvent, type WalletEvent } from './wallet-events'
import { open, seal, type WalletKeys } from './wallet-keys'

export type ConnectionListener = {
  event: (event: WalletEvent, author: string) => void
  skipped: () => void
  ready: (me: string) => void // the account's own author in the wallet, which only the relay knows
  failed: (message: string) => void
}

export type WalletConnection = {
  post: (event: WalletEvent) => Promise<void>
  close: () => void
}

const lostMessage = "Lost the connection to the portal's relay."

// Joins the wallet as the signed-in account and replays its events from the start, with the relay's name for
// who posted each event, then the account's own name. A relay failure ends the connection and says
// why; the member decides when to try again, and a session the relay no longer knows asks to sign
// in again. An event that doesn't open or fit the rules is skipped, so one bad post can't block
// the wallet.
export function connectWallet(
  keys: WalletKeys,
  session: PortalSession,
  listener: ConnectionListener,
): WalletConnection {
  const socket = new WebSocket(eventsUrl(relayOrigin(), keys.walletId))
  let lastSequence = 0
  let seenSequence = 0
  let seenTerminal = false
  let finished = false
  let handling = Promise.resolve()
  const pinging = setInterval(() => {
    if (socket.readyState === WebSocket.OPEN) socket.send(keepAlive.request)
  }, keepAlive.intervalMilliseconds)

  const stop = () => {
    finished = true
    clearInterval(pinging)
    socket.close()
  }

  const fail = (message: string) => {
    if (finished) return

    stop()

    if (message === signInAgainMessage) endSession(session)

    listener.failed(message)
  }

  const send = (message: ClientMessage) => socket.send(JSON.stringify(message))

  socket.addEventListener('open', () =>
    send({
      type: 'join',
      token: keys.token,
      after: 0,
      account: session.account,
      session: session.session,
    }),
  )
  // Behind the messages still being read, so the relay's own error is the one shown. A listener
  // that throws ends the connection too, rather than leaving the wallet silent.
  const after = (step: () => void | Promise<void>) => {
    handling = handling.then(step).catch((error) => fail(textOf(error)))
  }

  socket.addEventListener('close', (event) => after(() => fail(event.reason || lostMessage)))
  socket.addEventListener('error', () => after(() => fail(unreachableRelayMessage)))
  socket.addEventListener('message', (event) => {
    const text = String(event.data)

    if (text === keepAlive.response) return

    const message = parseServerMessage(text)
    let opened: Promise<unknown> | null = null

    if (!finished && !seenTerminal) {
      if (!message || message.type === 'error') {
        seenTerminal = true
      } else if (message.type === 'message') {
        if (message.sequence <= seenSequence) {
          seenTerminal = true
        } else {
          seenSequence = message.sequence
          // Start decrypting events as frames arrive while still checking sequence and delivering in order.
          opened = open(keys, message.body).catch(() => null)
        }
      }
    }

    after(async () => {
      if (finished) return
      if (!message) return fail(unreadableRelayMessage)
      if (message.type === 'error') return fail(message.message)
      if (message.type === 'ready') return listener.ready(message.author)
      if (message.sequence <= lastSequence) return fail('The relay sent messages out of order.')

      lastSequence = message.sequence

      const walletEvent = parseWalletEvent(await opened)

      if (walletEvent) listener.event(walletEvent, message.author)
      else listener.skipped()
    })
  })

  return {
    post: async (walletEvent) => {
      if (finished || socket.readyState !== WebSocket.OPEN) {
        throw new Error('Not connected')
      }

      if (!parseWalletEvent(walletEvent)) throw new Error("This doesn't fit the wallet's limits")

      send({ type: 'post', body: await seal(keys, walletEvent) })
    },
    close: stop,
  }
}
