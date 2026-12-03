import { h } from 'preact'
import { afterEach, describe, expect, it } from 'vitest'
import type { MiniscriptPolicySummary } from '../src/shared/wallet-types'
import { HomeDock } from '../src/ui/pages/popup/home/home-dock'
import { appState } from '../src/ui/stores/app'
import { buttonNamed, show, walletState } from './popup-render'

async function showDock(miniscriptPolicy: MiniscriptPolicySummary | null): Promise<void> {
  const state = walletState({ miniscriptPolicy })

  appState.value = {
    ...state,
    wallets: state.wallets.map((wallet) => ({
      ...wallet,
      kind: miniscriptPolicy ? 'miniscript' : wallet.kind,
      parentWalletId: miniscriptPolicy ? 'seed' : null,
    })),
  }
  await show(h(HomeDock, {}))
}

afterEach(async () => {
  await show(null)
  appState.value = null
})

describe("Home's dock", () => {
  const cosigned = { summary: '2-of-2 · Taproot · Cosigned', canSpendAlone: false, cosigns: true }

  it('sends from a wallet the seed spends alone', async () => {
    await showDock(null)
    expect(buttonNamed('Send')).toBeDefined()

    await showDock({ summary: 'Solo vault · Taproot', canSpendAlone: true, cosigns: true })
    expect(buttonNamed('Send')).toBeDefined()
    expect(buttonNamed('Propose')).toBeUndefined()
  })

  it('proposes from a wallet the seed signs only with cosigners', async () => {
    await showDock(cosigned)

    expect(buttonNamed('Propose')).toBeDefined()
    expect(buttonNamed('Send')).toBeUndefined()
  })

  // Send has no path to hand to the portal, and says the seed signs none.
  it('offers no proposal from a wallet the seed signs no path of', async () => {
    await showDock({ ...cosigned, summary: "2-of-2 · Taproot · Can't sign", cosigns: false })

    expect(buttonNamed('Send')).toBeDefined()
    expect(buttonNamed('Propose')).toBeUndefined()
  })
})
