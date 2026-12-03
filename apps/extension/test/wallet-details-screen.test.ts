import { h } from 'preact'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { sharedWalletDisclosure } from '../src/shared/portal-sharing'
import type { BackupStep, MiniscriptDetails } from '../src/shared/wallet-types'
import { BackupReminder } from '../src/ui/pages/popup/home/backup-reminder'
import { WalletDetailsScreen } from '../src/ui/pages/popup/wallets/wallet-details-screen'
import { appState } from '../src/ui/stores/app'
import { currentScreen, resetTo } from '../src/ui/stores/navigation'
import {
  buttonLabelled,
  buttonNamed,
  click,
  requestsFor,
  screen,
  serve,
  settle,
  show,
  typeInto,
  walletState,
} from './popup-render'

const key =
  "[4ba43603/87'/1'/0']tpubDCyFWFNK7B8U86EyYer1ejGN2fKiQzq5ZV7u2aFmje24AGm9T9fDewjBiPY7Wnws8RoNYUkib22ymsiNxhqSnhxdGSJe5PP6kJgpW4XuQB1"
const details: MiniscriptDetails = {
  parentName: 'first',
  context: 'tr',
  policySummary: 'Solo + ~1 yr recovery · Taproot',
  signs: true,
  portalLinked: true,
  script: 'tr(Cold,and_v(v:pk(Hot),older(52560)))',
  descriptor: 'tr(…)#checksum',
  checksum: 'checksum',
  keyNames: ['Cold', 'Hot'],
  keys: [
    { position: 0, expression: key, yours: false },
    { position: 1, expression: key.replace('4ba43603', '0f0e0d0c'), yours: true },
  ],
  paths: [
    { signers: [{ threshold: 1, keys: [0] }], older: null, after: null, hashLocks: 0 },
    { signers: [{ threshold: 1, keys: [1] }], older: 52_560, after: null, hashLocks: 0 },
  ],
  heldPaths: [],
  soloKeys: [],
}

function withVault(backupStep: BackupStep | null): void {
  const state = walletState()

  appState.value = {
    ...state,
    wallets: [
      ...state.wallets,
      {
        id: 'vault',
        name: 'Vault',
        kind: 'miniscript',
        layout: 'lanes',
        parentWalletId: 'first',
        backupStep,
      },
    ],
    activeWalletId: 'vault',
  }
}

function serveDetails(
  opening: { ok: true; result: null } | { ok: false; error: string },
  shown: MiniscriptDetails = details,
  onChain: { ok: true; result: { inscriptionId: string | null } } | { ok: false; error: string } = {
    ok: true,
    result: { inscriptionId: null },
  },
) {
  return serve((request) => {
    if (request.operation === 'wallet.details') return { ok: true, result: shown }
    if (request.operation === 'wallet.openInPortal') return opening
    if (request.operation === 'wallet.backupOnChain') return onChain

    return { ok: false, error: `Unexpected ${request.operation}` }
  })
}

async function openSheet(label: 'Keys' | 'Script & descriptor' | 'Backup'): Promise<void> {
  await click(buttonLabelled(label))
  await settle()
}

async function closeSheet(): Promise<void> {
  await click(buttonLabelled('Close'))
  await settle()
}

describe('wallet details', () => {
  beforeEach(() => fakeBrowser.reset())

  afterEach(async () => {
    await show(null)
    resetTo({ name: 'home' })
  })

  it('shows spend paths, summary facts, and opens sheets for keys, script and backup', async () => {
    withVault(null)
    serveDetails({ ok: true, result: null })
    await show(h(WalletDetailsScreen, { walletId: 'vault' }))
    await settle()

    const paths = [...screen().querySelectorAll('[data-testid="spend-path"]')]

    expect(paths.map((path) => path.textContent)).toEqual([
      'ColdAny time',
      'HotAfter 52,560 blocks per coinabout 365 days',
    ])
    expect(screen().textContent).toContain('Solo + ~1 yr recovery')
    expect(screen().textContent).toContain('Taproot')
    expect(screen().textContent).toContain('Signs withfirst')
    expect(screen().textContent).toContain('checksum')
    expect(buttonLabelled('Copy descriptor')).toBeDefined()
    expect(buttonLabelled('Keys')?.textContent).toContain('Cold, Hot (first)')
    expect(buttonLabelled('Script & descriptor')?.textContent).toContain(
      'tr(Cold, and_v(v:pk(Hot), older(52560)))',
    )
    expect(buttonLabelled('Backup')?.textContent).toContain('File saved · Not inscribed on chain')

    // Dense technical details stay out of the main scroll until their row opens a sheet.
    expect(screen().querySelector('[data-testid="wallet-script"]')).toBeNull()
    expect(screen().querySelectorAll('[data-testid="wallet-key"]')).toHaveLength(0)

    await openSheet('Keys')
    const keys = [...screen().querySelectorAll('[data-testid="wallet-key"]')]

    expect(keys.map((row) => row.querySelector('span')?.textContent)).toEqual(['Cold', 'Hotfirst'])
    expect(buttonLabelled('Copy Cold public key')).toBeDefined()
    await closeSheet()

    await openSheet('Script & descriptor')
    expect(screen().querySelector('[data-testid="wallet-script"]')?.textContent).toBe(
      details.script,
    )
    expect(buttonNamed('Copy descriptor')).toBeDefined()
    await closeSheet()

    await openSheet('Backup')
    expect(screen().textContent).toContain('Keep the backup file with your recovery phrase.')
    expect(buttonNamed('Download backup')).toBeDefined()
    await closeSheet()
  })

  it("says what the key it doesn't hold waits for to spend alone", async () => {
    withVault(null)
    serveDetails(
      { ok: true, result: null },
      {
        ...details,
        keys: details.keys.map((item) => ({ ...item, yours: item.position === 0 })),
        soloKeys: [{ position: 1, paths: [{ older: 52_560, after: null, hashLocks: 0 }] }],
      },
    )
    await show(h(WalletDetailsScreen, { walletId: 'vault' }))
    await settle()

    expect(screen().textContent).toContain(
      "This Saffron doesn't hold the key named Hot, which can spend alone 52,560 blocks after each coin confirms.",
    )
  })

  it('claims no signature for a recovery phrase that signs none of the paths', async () => {
    const policySummary = "3 spend paths · Taproot · Can't sign"

    withVault(null)
    serveDetails({ ok: true, result: null }, { ...details, policySummary, signs: false })
    await show(h(WalletDetailsScreen, { walletId: 'vault' }))
    await settle()

    expect(screen().textContent).toContain("3 spend paths · Can't sign")
    expect(screen().textContent).toContain('Added underfirst')
    expect(screen().textContent).not.toContain('Signs with')
  })

  // The side panel stays in sight beside the portal's tab, and hears of nothing but its focus.
  it('reads the wallet again when its window is back in use', async () => {
    let shown = { ...details, portalLinked: false }

    withVault(null)
    serve((request) => {
      if (request.operation === 'wallet.details') return { ok: true, result: shown }
      if (request.operation === 'wallet.backupOnChain') {
        return { ok: true, result: { inscriptionId: null } }
      }

      return { ok: false, error: `Unexpected ${request.operation}` }
    })
    await show(h(WalletDetailsScreen, { walletId: 'vault' }))
    await settle()
    expect(buttonNamed('Share in portal')).toBeDefined()

    shown = { ...details, portalLinked: true }
    window.dispatchEvent(new window.Event('focus'))
    await settle()

    expect(buttonNamed('Share in portal')).toBeUndefined()
    expect(buttonNamed('Open in portal')).toBeDefined()

    await openSheet('Keys')
    expect(buttonNamed('Edit in portal')).toBeDefined()
  })

  it('shows the wallet again once a read that failed is followed by one that works', async () => {
    let failing = false

    withVault(null)
    serve((request) => {
      if (request.operation === 'wallet.backupOnChain') {
        return { ok: true, result: { inscriptionId: null } }
      }

      if (request.operation !== 'wallet.details') {
        return { ok: false, error: `Unexpected ${request.operation}` }
      }

      return failing ? { ok: false, error: 'Locked' } : { ok: true, result: details }
    })
    await show(h(WalletDetailsScreen, { walletId: 'vault' }))
    await settle()

    failing = true
    window.dispatchEvent(new window.Event('focus'))
    await settle()

    expect(screen().textContent).toContain('Locked')
    expect(buttonNamed('Open in portal')).toBeUndefined()

    failing = false
    window.dispatchEvent(new window.Event('focus'))
    await settle()

    expect(screen().textContent).not.toContain('Locked')
    expect(buttonNamed('Open in portal')).toBeDefined()
  })

  // Share in portal ends in another tab, and the wallet's key names are the portal's from then on.
  it('reads the wallet again when the screen is back in sight, and after a rename is refused', async () => {
    let shown = { ...details, portalLinked: false }

    withVault(null)

    const { requests } = serve((request) => {
      if (request.operation === 'wallet.details') return { ok: true, result: shown }
      if (request.operation === 'wallet.backupOnChain') {
        return { ok: true, result: { inscriptionId: null } }
      }
      if (request.operation === 'wallet.renameKey') return { ok: false, error: 'Named in portal' }

      return { ok: false, error: `Unexpected ${request.operation}` }
    })

    await show(h(WalletDetailsScreen, { walletId: 'vault' }))
    await settle()
    await openSheet('Keys')
    expect(buttonNamed('Rename')).toBeDefined()
    expect(buttonNamed('Edit in portal')).toBeUndefined()

    shown = { ...details, portalLinked: true }
    document.dispatchEvent(new window.Event('visibilitychange'))
    await settle()

    expect(buttonNamed('Rename')).toBeUndefined()
    expect(buttonNamed('Edit in portal')).toBeDefined()

    // A rename asked for before the screen read the wallet again is refused, and shows why.
    shown = { ...details, portalLinked: false }
    document.dispatchEvent(new window.Event('visibilitychange'))
    await settle()
    await click(buttonNamed('Rename'))
    shown = { ...details, portalLinked: true }

    const field = screen().querySelector<HTMLInputElement>('input[aria-label="Name for Cold"]')

    await typeInto(field ?? undefined, 'Vault key')
    field?.dispatchEvent(new window.Event('blur'))
    await settle()

    expect(requestsFor(requests, 'wallet.renameKey')).toBe(1)
    expect(screen().textContent).toContain('Named in portal')
    expect(buttonNamed('Rename')).toBeUndefined()
    expect(buttonNamed('Edit in portal')).toBeDefined()
  })

  it('opens the wallet in the portal', async () => {
    withVault(null)

    const { requests } = serveDetails({ ok: true, result: null })

    await show(h(WalletDetailsScreen, { walletId: 'vault' }))
    await settle()
    await click(buttonNamed('Open in portal'))

    expect(
      requests.find((request) => request.operation === 'wallet.openInPortal')?.payload,
    ).toEqual({ walletId: 'vault' })
  })

  it('keeps backup needed on the main screen, and says why the portal did not open', async () => {
    withVault('download')
    serveDetails({ ok: false, error: 'Saffron is locked' })
    await show(h(WalletDetailsScreen, { walletId: 'vault' }))
    await settle()

    expect(screen().textContent).toContain('Backup needed')
    expect(buttonNamed('Download backup')).toBeDefined()
    expect(buttonLabelled('Backup')?.textContent).toContain('Backup file required before receiving')

    await click(buttonNamed('Open in portal'))
    await settle()

    expect(screen().textContent).toContain('Saffron is locked')
  })

  it('shows portal errors inside an open sheet when opening the portal from there', async () => {
    withVault(null)
    serveDetails({ ok: false, error: 'Saffron is locked' })
    await show(h(WalletDetailsScreen, { walletId: 'vault' }))
    await settle()

    await openSheet('Keys')
    await click(buttonNamed('Edit in portal'))
    await settle()

    expect(screen().querySelector('dialog')?.textContent).toContain('Saffron is locked')
  })

  it('shows on-chain backup status on the Backup row and inside the Backup sheet', async () => {
    const inscriptionId = '4a9e8bc72f1d0e5b9c3a71f4d6208e1b9a4c7d2e5f801a3c6b9d2e4f7a0c1b2di0'

    withVault(null)
    serveDetails({ ok: true, result: null }, details, { ok: true, result: { inscriptionId } })
    await show(h(WalletDetailsScreen, { walletId: 'vault' }))
    await settle()

    expect(buttonLabelled('Backup')?.textContent).toContain(
      'File saved · Inscribed (4a9e8bc72f1d…)',
    )

    await openSheet('Backup')
    expect(screen().querySelector('[data-testid="backup-on-chain"]')?.textContent).toContain(
      'Inscribed in 4a9e8bc72f1d…',
    )
    expect(buttonNamed('Copy inscription ID')).toBeDefined()
  })

  it('reports an on-chain lookup failure on the row and in the Backup sheet', async () => {
    withVault(null)
    serveDetails({ ok: true, result: null }, details, {
      ok: false,
      error: "Can't reach the backup index",
    })
    await show(h(WalletDetailsScreen, { walletId: 'vault' }))
    await settle()

    expect(buttonLabelled('Backup')?.textContent).toContain('File saved · On-chain check failed')

    await openSheet('Backup')
    expect(screen().querySelector('dialog')?.textContent).toContain("Can't reach the backup index")
  })

  it('asks for the backup on Home, and opens the details for it', async () => {
    withVault('download')
    await show(h(BackupReminder, {}))

    const reminder = screen().querySelector('[data-testid="backup-reminder"]')

    expect(reminder?.textContent).toBe('Back up this wallet before receiving')

    await click(reminder ?? undefined)

    expect(currentScreen.value).toEqual({ name: 'wallet-details', walletId: 'vault' })
  })

  it('asks nothing on Home once the backup is saved, or for other wallets', async () => {
    withVault(null)
    await show(h(BackupReminder, {}))

    expect(screen().querySelector('[data-testid="backup-reminder"]')).toBeNull()

    appState.value = walletState()
    await show(h(BackupReminder, {}))

    expect(screen().querySelector('[data-testid="backup-reminder"]')).toBeNull()
  })

  it('prevents local key rename on portal-linked wallets', async () => {
    withVault(null)
    serveDetails({ ok: true, result: null }, { ...details, portalLinked: true })
    await show(h(WalletDetailsScreen, { walletId: 'vault' }))
    await settle()

    expect(buttonNamed('Open in portal')).toBeDefined()

    await openSheet('Keys')
    expect(buttonNamed('Rename')).toBeUndefined()
    expect(buttonNamed('Edit in portal')).toBeDefined()
    // A rename in the portal reaches Saffron only when the wallet is saved to it again.
    expect(screen().querySelector('[data-testid="key-names-source"]')?.textContent).toContain(
      'Save to Saffron in the portal brings newer ones',
    )
  })

  it('allows local key rename and offers Share in portal on local-only wallets', async () => {
    withVault(null)
    serveDetails({ ok: true, result: null }, { ...details, portalLinked: false })
    await show(h(WalletDetailsScreen, { walletId: 'vault' }))
    await settle()

    expect(buttonNamed('Share in portal')).toBeDefined()

    await openSheet('Keys')
    expect(buttonNamed('Rename')).toBeDefined()
  })

  // Sharing opens no window, and Saffron confirms the member's key on the way: the screen says so.
  it('says what the portal gets before a wallet that is at none is shared with it', async () => {
    withVault(null)
    serveDetails({ ok: true, result: null }, { ...details, portalLinked: false })
    await show(h(WalletDetailsScreen, { walletId: 'vault' }))
    await settle()

    expect(screen().querySelector('[data-testid="share-disclosure"]')?.textContent).toBe(
      sharedWalletDisclosure,
    )
    expect(sharedWalletDisclosure).toContain('Saffron confirms your key there')

    await openSheet('Backup')
    expect(buttonNamed('Back up on chain')).toBeDefined()
    expect(screen().querySelector('[data-testid="backup-on-chain-hint"]')?.textContent).toBe(
      "The portal inscribes it on chain, from the wallet's Vault tab. Back up on chain shares the wallet with the portal first.",
    )
  })

  it('says nothing of sharing for a wallet that is at a portal already', async () => {
    withVault(null)
    serveDetails({ ok: true, result: null })
    await show(h(WalletDetailsScreen, { walletId: 'vault' }))
    await settle()

    expect(screen().querySelector('[data-testid="share-disclosure"]')).toBeNull()

    await openSheet('Backup')
    expect(screen().querySelector('[data-testid="backup-on-chain-hint"]')?.textContent).toBe(
      "The portal inscribes it on chain, from the wallet's Vault tab.",
    )
  })
})
