import { parseHTML } from 'linkedom'
import { h, render } from 'preact'
import { act } from 'preact/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { endSession, startSession } from '../src/account/session'
import { readEvents } from '../src/events/read-events'
import { newWalletSecret } from '../src/events/wallet-keys'
import { useWalletSummaries, walletSummaries } from '../src/ui/use-wallet-summaries'
import { addressSession } from './session-fixture'

vi.mock('../src/events/read-events', () => ({ readEvents: vi.fn() }))

const { window, document } = parseHTML('<!doctype html><html><body><main></main></body></html>')

Object.assign(globalThis, { window, document })

describe("the wallets' summaries", () => {
  // The relay refusing a session ends it in the middle of a read, and Preact runs the reading
  // effect's cleanup only after the next paint.
  it("keeps no wallet's secret from a read that fails as its session ends", async () => {
    const secret = newWalletSecret()
    const main = document.querySelector('main') as unknown as Element
    let fail: (error: Error) => void = () => {}

    function Reading() {
      useWalletSummaries([{ secret }], addressSession)

      return null
    }

    vi.mocked(readEvents).mockReturnValue(
      new Promise((_resolve, reject) => {
        fail = reject
      }),
    )
    startSession(addressSession)
    await act(() => {
      render(h(Reading, {}), main)
    })

    expect(walletSummaries.value.get(secret)).toEqual({ kind: 'reading' })

    endSession(addressSession)
    fail(new Error('Sign in again.'))
    await new Promise((resolve) => setTimeout(resolve))

    expect(walletSummaries.value.size).toBe(0)
  })
})
