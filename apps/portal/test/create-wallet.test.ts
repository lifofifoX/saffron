import { miniscriptAccountPath, networks, privateKeysAt, signLegacyMessage } from '@saffron/core'
import { describe, expect, it, vi } from 'vitest'
import {
  createWallet,
  otherEchoMessage,
  unconfirmedWalletMessage,
} from '../src/events/create-wallet'
import { connectWallet } from '../src/events/wallet-connection'
import type { WalletEvent } from '../src/events/wallet-events'
import { newWalletSecret } from '../src/events/wallet-keys'
import { saffronSession } from './session-fixture'
import { accountKey, seed } from './wallet-fixtures'

vi.mock('../src/events/wallet-connection', () => ({ connectWallet: vi.fn() }))

const events: WalletEvent[] = [0, 1].map((slot) => ({
  kind: 'key',
  slot,
  key: accountKey(slot),
  source: 'backup',
}))

// A relay that stores each post and sends back what `echo` makes of it.
function relayEchoing(echo: (event: WalletEvent) => WalletEvent): void {
  vi.mocked(connectWallet).mockImplementation((_keys, _session, listener) => {
    queueMicrotask(() => listener.ready('A'.repeat(22)))

    return {
      post: async (event) => listener.event(echo(event), 'A'.repeat(22)),
      close: () => undefined,
    }
  })
}

describe('creating a wallet', () => {
  it('returns once the relay has sent back every event as it was posted', async () => {
    relayEchoing((event) => event)

    await expect(createWallet(newWalletSecret(), saffronSession, events)).resolves.toBeUndefined()
  })

  it('posts author-dependent events from afterReady after the initial events and waits for them', async () => {
    const posted: WalletEvent[] = []
    const author = 'M'.repeat(22)

    vi.mocked(connectWallet).mockImplementation((_keys, _session, listener) => {
      queueMicrotask(() => listener.ready(author))

      return {
        post: async (event) => {
          posted.push(event)
          listener.event(event, author)
        },
        close: () => undefined,
      }
    })

    const [privateKey] = privateKeysAt(seed, [miniscriptAccountPath(networks.regtest, 0)]).values()
    const signature = signLegacyMessage('proof', privateKey as Uint8Array)
    const member: WalletEvent = { kind: 'member', slot: 0, signature }
    const afterReady = vi.fn(async () => [member])

    await expect(
      createWallet(newWalletSecret(), saffronSession, events, afterReady),
    ).resolves.toBeUndefined()
    expect(afterReady).toHaveBeenCalledWith(author)
    expect(posted).toEqual([...events, member])
  })

  it('posts nothing and closes when afterReady fails', async () => {
    const post = vi.fn(async () => undefined)
    const close = vi.fn()

    vi.mocked(connectWallet).mockImplementation((_keys, _session, listener) => {
      queueMicrotask(() => listener.ready('M'.repeat(22)))

      return { post, close }
    })

    await expect(
      createWallet(newWalletSecret(), saffronSession, events, async () => {
        throw new Error('Handoff expired')
      }),
    ).rejects.toThrow('Handoff expired')
    expect(post).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalled()
  })

  it('refuses a relay that sends back another event in place of one', async () => {
    relayEchoing(() => events[0] as WalletEvent)

    await expect(createWallet(newWalletSecret(), saffronSession, events)).rejects.toThrow(
      otherEchoMessage,
    )
  })

  it('stops waiting for a relay that never sends an event back', async () => {
    let connect: () => void = () => undefined
    const connected = new Promise<void>((resolve) => {
      connect = resolve
    })

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.mocked(connectWallet).mockImplementation((_keys, _session, listener) => {
      connect()
      queueMicrotask(() => listener.ready('A'.repeat(22)))

      return { post: async () => undefined, close: () => undefined }
    })

    const refused = expect(createWallet(newWalletSecret(), saffronSession, events)).rejects.toThrow(
      unconfirmedWalletMessage,
    )

    await connected
    await vi.advanceTimersByTimeAsync(30_000)
    await refused
    vi.useRealTimers()
  })
})
