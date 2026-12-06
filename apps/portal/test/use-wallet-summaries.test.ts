import { parseHTML } from 'linkedom'
import { h, render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { endSession, startSession } from '../src/account/session'
import { type EventsRead, readEvents } from '../src/events/read-events'
import { newWalletSecret } from '../src/events/wallet-keys'
import { summarizeWallet } from '../src/spend/wallet-summary'
import { useWalletSummaries, walletSummaries } from '../src/ui/use-wallet-summaries'
import { addressSession } from './session-fixture'

vi.mock('../src/config', () => ({ portalOrigin: () => 'http://portal.test' }))
vi.mock('../src/events/read-events', () => ({ readEvents: vi.fn() }))
vi.mock('../src/spend/wallet-summary', () => ({ summarizeWallet: vi.fn() }))

const { window, document } = parseHTML('<!doctype html><html><body><main></main></body></html>')

Object.assign(globalThis, { window, document })

const main = document.querySelector('main') as unknown as Element

function Reading({ secret }: { secret: string }) {
  useWalletSummaries([{ secret }], addressSession)

  return null
}

type PendingRead = { resolve: (read: EventsRead) => void; reject: (error: Error) => void }

// A signed-in page reading this wallet's summary, with the read still under way.
async function reading(secret: string): Promise<PendingRead> {
  let pending: PendingRead = { resolve: () => {}, reject: () => {} }

  vi.mocked(readEvents).mockReturnValue(
    new Promise((resolve, reject) => {
      pending = { resolve, reject }
    }),
  )
  startSession(addressSession)
  await act(() => {
    render(h(Reading, { secret }), main)
  })

  return pending
}

function settled(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve))
}

afterEach(async () => {
  await act(() => {
    render(null, main)
  })
})

// The relay refusing a session ends it in the middle of a read, and Preact runs the reading
// effect's cleanup only after the next paint.
describe("a wallet's summary read as its session ends", () => {
  it("keeps no wallet's secret when the read fails", async () => {
    const secret = newWalletSecret()
    const read = await reading(secret)

    expect(walletSummaries.value.get(secret)).toEqual({ kind: 'reading' })

    endSession(addressSession)
    read.reject(new Error('Sign in again.'))
    await settled()

    expect(walletSummaries.value.size).toBe(0)
  })

  // The list's copy of the wallet went with the session, and nothing else says the events still
  // build that wallet.
  it("reads no coins when the wallet's events arrive", async () => {
    const read = await reading(newWalletSecret())

    endSession(addressSession)
    read.resolve({ walletId: 'aa'.repeat(16), me: 'bb'.repeat(32), events: [], skipped: 0 })
    await settled()

    expect(summarizeWallet).not.toHaveBeenCalled()
  })
})
