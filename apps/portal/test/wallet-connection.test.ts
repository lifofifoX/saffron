import { keepAlive, signInAgainMessage } from '@saffron/relay/protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { currentSession, startSession } from '../src/account/session'
import { readEvents } from '../src/events/read-events'
import { type ConnectionListener, connectWallet } from '../src/events/wallet-connection'
import { newWalletSecret, seal, walletKeys } from '../src/events/wallet-keys'
import { unreadableRelayMessage } from '../src/relay-messages'
import { saffronSession } from './session-fixture'

vi.mock('../src/config', () => ({ relayOrigin: () => 'http://relay.test' }))

class FakeSocket extends EventTarget {
  static readonly OPEN = 1
  static latest: FakeSocket | null = null
  readyState = FakeSocket.OPEN
  sent: string[] = []

  constructor() {
    super()
    FakeSocket.latest = this
  }

  send(text: string) {
    this.sent.push(text)
  }

  close() {
    this.readyState = 3
  }

  receive(data: string) {
    this.dispatchEvent(new MessageEvent('message', { data }))
  }

  open() {
    this.dispatchEvent(new Event('open'))
  }
}

function listening(overrides: Partial<ConnectionListener> = {}): ConnectionListener {
  return {
    event: () => undefined,
    skipped: () => undefined,
    ready: () => undefined,
    failed: vi.fn(),
    ...overrides,
  }
}

function socket(): FakeSocket {
  if (!FakeSocket.latest) throw new Error('No socket opened')

  return FakeSocket.latest
}

// The relay names the account's author in the wallet once it has replayed the events.
const me = 'M'.repeat(22)
const ready = JSON.stringify({ type: 'ready', author: me })

describe('a wallet connection', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    vi.stubGlobal('WebSocket', FakeSocket)
    FakeSocket.latest = null
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('ends with the error of a listener that throws, and stops pinging', async () => {
    const listener = listening({
      ready: () => {
        throw new Error('The wallet page broke')
      },
    })

    connectWallet(await walletKeys(newWalletSecret()), saffronSession, listener)
    socket().receive(ready)
    await vi.waitFor(() => expect(listener.failed).toHaveBeenCalledWith('The wallet page broke'))

    vi.advanceTimersByTime(keepAlive.intervalMilliseconds * 2)

    expect(socket().readyState).toBe(3)
    expect(socket().sent).not.toContain(keepAlive.request)
  })

  it('pings the relay while open, and reads nothing into its answer', async () => {
    const listener = listening()

    connectWallet(await walletKeys(newWalletSecret()), saffronSession, listener)
    vi.advanceTimersByTime(keepAlive.intervalMilliseconds)
    socket().receive(keepAlive.response)
    await Promise.resolve()

    expect(socket().sent).toEqual([keepAlive.request])
    expect(listener.failed).not.toHaveBeenCalled()
  })

  it('joins as the signed-in account, and hands on who posted each event', async () => {
    const keys = await walletKeys(newWalletSecret())
    const event = vi.fn()

    connectWallet(keys, saffronSession, listening({ event }))
    socket().open()

    expect(JSON.parse(socket().sent[0] ?? '')).toEqual({
      type: 'join',
      token: keys.token,
      after: 0,
      account: saffronSession.account,
      session: saffronSession.session,
    })

    const body = await seal(keys, { kind: 'cancel', txid: 'a'.repeat(64) })

    socket().receive(JSON.stringify({ type: 'message', sequence: 1, author: 'B'.repeat(22), body }))
    await vi.waitFor(() =>
      expect(event).toHaveBeenCalledWith({ kind: 'cancel', txid: 'a'.repeat(64) }, 'B'.repeat(22)),
    )
  })

  // Members can't work out each other's author, so the portal can't work out its own either.
  it('learns its own author from the relay when the events are replayed', async () => {
    const whenReady = vi.fn()

    connectWallet(
      await walletKeys(newWalletSecret()),
      saffronSession,
      listening({ ready: whenReady }),
    )
    socket().receive(ready)

    await vi.waitFor(() => expect(whenReady).toHaveBeenCalledWith(me))
  })

  it("stops at a relay that doesn't name the account's author", async () => {
    const listener = listening()

    connectWallet(await walletKeys(newWalletSecret()), saffronSession, listener)
    socket().receive(JSON.stringify({ type: 'ready' }))

    await vi.waitFor(() => expect(listener.failed).toHaveBeenCalledWith(unreadableRelayMessage))
  })

  it('reads the events once, with the author the relay names the account', async () => {
    const secret = newWalletSecret()
    const keys = await walletKeys(secret)
    const read = readEvents(secret, saffronSession)

    await vi.waitFor(() => expect(FakeSocket.latest).not.toBeNull())
    socket().receive(
      JSON.stringify({
        type: 'message',
        sequence: 1,
        author: 'B'.repeat(22),
        body: await seal(keys, { kind: 'cancel', txid: 'a'.repeat(64) }),
      }),
    )
    socket().receive(ready)

    expect(await read).toEqual({
      walletId: keys.walletId,
      me,
      events: [{ author: 'B'.repeat(22), event: { kind: 'cancel', txid: 'a'.repeat(64) } }],
      skipped: 0,
    })
  })

  it('signs out when the relay no longer knows the session', async () => {
    const listener = listening()

    startSession(saffronSession)
    connectWallet(await walletKeys(newWalletSecret()), saffronSession, listener)
    socket().receive(JSON.stringify({ type: 'error', message: signInAgainMessage }))

    await vi.waitFor(() => expect(listener.failed).toHaveBeenCalledWith(signInAgainMessage))
    expect(currentSession.value).toBeNull()
  })

  it('keeps a newer sign-in when an older session ends', async () => {
    const listener = listening()
    const newer = { ...saffronSession, session: 'N'.repeat(43) }

    startSession(newer)
    connectWallet(await walletKeys(newWalletSecret()), saffronSession, listener)
    socket().receive(JSON.stringify({ type: 'error', message: signInAgainMessage }))

    await vi.waitFor(() => expect(listener.failed).toHaveBeenCalledWith(signInAgainMessage))
    expect(currentSession.value).toEqual(newer)
  })
})
