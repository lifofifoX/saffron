import { parseHTML } from 'linkedom'
import { h, render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { saffronWallets } from '../src/account/saffron-wallets'
import type { PortalSession } from '../src/account/session'
import { newWalletSecret } from '../src/events/wallet-keys'
import { HomePage } from '../src/ui/pages/home-page'
import type { SummaryState } from '../src/ui/use-wallet-summaries'

const summaries = new Map<string, SummaryState>()
const keptLink = newWalletSecret()

vi.mock('../src/ui/use-wallet-summaries', async (original) => ({
  ...(await original<typeof import('../src/ui/use-wallet-summaries')>()),
  useWalletSummaries: () => summaries,
}))

vi.mock('../src/ui/use-set-up', () => ({
  useSetUp: () => ({ working: null, error: null, start: () => {} }),
}))

const { window, document } = parseHTML('<!doctype html><html><body><main></main></body></html>')

Object.assign(globalThis, { window, document })

const session: PortalSession = {
  account: 'saffron-test',
  session: 's',
  expiresAt: 0,
  listKey: null,
  fingerprint: null,
}

function root(): Element {
  const main = document.querySelector('main')

  if (!main) throw new Error('The test document has no root')

  return main
}

async function showStartPage(): Promise<void> {
  await act(() => {
    render(h(HomePage, { session }), root())
  })
}

function rows(): (string | null)[] {
  return [...root().querySelectorAll('[data-testid="saffron-row"]')].map((row) => row.textContent)
}

// Saffron names two wallets at sign-in: one it keeps an invite link to, which the relay has
// nothing for, and one that was never shared.
describe("the start page's wallets that are only in Saffron", () => {
  afterEach(async () => {
    saffronWallets.value = []
    summaries.clear()
    await act(() => {
      render(null, root())
    })
  })

  it('say what they are and what sharing one is for', async () => {
    saffronWallets.value = [{ saffronWalletId: 'new', name: 'Vault', secret: null, backup: null }]
    await showStartPage()

    expect(root().querySelector('[data-testid="only-in-saffron-note"]')?.textContent).toBe(
      'In your Saffron, not at this portal: share one to sign with cosigners here.',
    )
  })

  it('tell that sharing a wallet shared before reopens it for whoever has its link', async () => {
    saffronWallets.value = [
      { saffronWalletId: 'old', name: 'Mini', secret: keptLink, backup: null },
      { saffronWalletId: 'new', name: 'Vault', secret: null, backup: null },
    ]
    summaries.set(keptLink, { kind: 'read', summary: { kind: 'empty' } })
    await showStartPage()

    expect(rows()).toEqual([
      'MIMiniSharing reopens it for everyone who has its invite link.Share in portal',
      'VAVaultShare in portal',
    ])
    expect(
      root().querySelector('[data-testid="shared-before-note"]')?.getAttribute('title'),
    ).toContain('unless your list already has the wallet at another link')
  })

  it('leave a wallet the relay still has among the wallets that are here', async () => {
    saffronWallets.value = [
      { saffronWalletId: 'old', name: 'Mini', secret: keptLink, backup: null },
    ]
    summaries.set(keptLink, { kind: 'read', summary: { kind: 'keys', filled: 1, slots: 2 } })
    await showStartPage()

    expect(rows()).toEqual([])
    expect(root().querySelector('[data-testid="only-in-saffron-note"]')).toBeNull()
  })
})
