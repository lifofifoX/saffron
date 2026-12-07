import { keyExpressionAt, mnemonicToSeed, networks } from '@saffron/core'
import { parseHTML } from 'linkedom'
import { h, render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { endSession, startSession } from '../src/account/session'
import { rememberMyKey } from '../src/account/wallet-list'
import { type EventLog, useEventLog } from '../src/events/use-event-log'
import { type ConnectionListener, connectWallet } from '../src/events/wallet-connection'
import type { SetupEvent, WalletEvent } from '../src/events/wallet-events'
import { newWalletSecret } from '../src/events/wallet-keys'
import { addressSession, saffronSession } from './session-fixture'

vi.mock('../src/account/wallet-list', () => ({
  myKeysOf: () => new Map(),
  rememberMyKey: vi.fn(),
}))
vi.mock('../src/events/wallet-connection', () => ({ connectWallet: vi.fn() }))

const { window, document } = parseHTML('<!doctype html><html><body><main></main></body></html>')

Object.assign(globalThis, { window, document })

const main = document.querySelector('main') as unknown as Element
const setup: SetupEvent = {
  kind: 'setup',
  name: 'Family',
  network: 'regtest',
  context: 'tr',
  text: 'thresh(2,pk(Alice),pk(Bob),pk(Carol))',
  keyNames: null,
  createdAtHeight: 100,
}
const seed = await mnemonicToSeed(`${'zoo '.repeat(11)}wrong`, '')
const keyAt = (account: number) => keyExpressionAt(seed, `m/87'/1'/${account}'`, networks.regtest)
const alice = keyAt(0)
const bob = keyAt(1)

// The wallet's page as its events arrive: the setup, Alice's key from another member, then ready.
async function openWallet(post: (event: WalletEvent) => Promise<void>): Promise<() => EventLog> {
  let log: EventLog | null = null
  const secret = newWalletSecret()

  function Wallet() {
    log = useEventLog(secret, saffronSession)

    return null
  }

  vi.mocked(connectWallet).mockReturnValue({ post, close: () => {} })
  await act(() => {
    render(h(Wallet, {}), main)
  })
  await vi.waitFor(() => expect(connectWallet).toHaveBeenCalled())

  const listener = vi.mocked(connectWallet).mock.calls[0]?.[2] as ConnectionListener

  await act(() => {
    listener.event(setup, 'creator')
    listener.event({ kind: 'key', slot: 0, key: alice, source: 'saffron' }, 'creator')
    listener.ready('me')
  })

  return () => log as unknown as EventLog
}

describe("posting to a wallet's events", () => {
  beforeEach(() => {
    vi.mocked(connectWallet).mockReset()
    vi.mocked(rememberMyKey).mockReset()
    vi.stubGlobal('location', { origin: 'http://portal.test' })
    startSession(saffronSession)
  })

  afterEach(async () => {
    vi.unstubAllGlobals()
    endSession(saffronSession)
    endSession(addressSession)
    await act(() => {
      render(null, main)
    })
  })

  // The engine refuses a wallet that lists a key twice, which would leave it unbuildable for good.
  it('posts no key that already fills another slot, whatever origin it is written with', async () => {
    const post = vi.fn(async () => {})
    const log = await openWallet(post)
    const again = alice.replace(/^\[[0-9a-f]{8}/, '[00000000')

    await expect(
      log().post({ kind: 'key', slot: 1, key: again, source: 'pasted' }),
    ).rejects.toThrow('already fills another slot')
    expect(post).not.toHaveBeenCalled()
  })

  it('keeps a key it posted for the account that posted it, whoever is signed in once the relay has it', async () => {
    let taken = () => {}
    const log = await openWallet(
      () =>
        new Promise((resolve) => {
          taken = resolve
        }),
    )
    const posting = log().post({ kind: 'key', slot: 1, key: bob, source: 'pasted' })

    endSession(saffronSession)
    startSession(addressSession)
    taken()
    await posting

    expect(vi.mocked(rememberMyKey).mock.calls).toEqual([
      [expect.any(String), 'Family', { slot: 1, key: bob }, saffronSession.account],
    ])
  })
})
