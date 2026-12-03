import { Button, Notice, SaffronMark } from '@saffron/ui'
import { useEffect, useState } from 'preact/hooks'
import { HeroLayout } from '../../../components/hero-layout'
import { Screen } from '../../../components/screen'
import { appState, errorMessage, perform } from '../../../stores/app'
import { type ImportSource, navigate } from '../../../stores/navigation'
import { takeNewWalletRequest } from '../../../stores/start-screen'
import { closesOnBlur, surface } from '../../../stores/surface'
import { openTab } from '../../../stores/tab-page'
import { startDraft } from '../../../stores/wallet-draft'

export function WelcomeScreen() {
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const wallets = appState.value?.wallets ?? []
  const firstWallet = wallets.length === 0
  const active = wallets.find((wallet) => wallet.id === appState.value?.activeWalletId)
  const defaultSeed =
    wallets.find(
      (wallet) =>
        wallet.kind === 'mnemonic' &&
        wallet.id === (active?.kind === 'miniscript' ? active.parentWalletId : active?.id),
    ) ?? wallets.find((wallet) => wallet.kind === 'mnemonic')

  // A new recovery phrase is kept in memory only, and the toolbar popup closes when the user
  // switches apps to save it, so from there the wallet is made in a tab.
  async function createWallet() {
    setCreating(true)

    try {
      if (await closesOnBlur()) {
        await openTab('create-wallet')
        return
      }

      const { mnemonic } = await perform('wallet.generateMnemonic', { wordCount: 12 })

      startDraft('create', { mnemonic })
      navigate({ name: 'show-mnemonic' })
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setCreating(false)
    }
  }

  useEffect(() => {
    if (takeNewWalletRequest()) createWallet()
  }, [])

  function importWallet(source: ImportSource) {
    startDraft(source)
    navigate({ name: 'import-wallet', source })
  }

  async function connectLedger() {
    if (surface.value === 'tab') {
      startDraft('ledger')
      navigate({ name: 'connect-ledger' })
      return
    }

    try {
      await openTab('connect-ledger')
    } catch (caught) {
      setError(errorMessage(caught))
    }
  }

  const actions = (
    <>
      <Button fullWidth loading={creating} onClick={createWallet}>
        Create a new wallet
      </Button>
      <Button fullWidth variant="secondary" onClick={() => importWallet('import-mnemonic')}>
        Import recovery phrase
      </Button>
      <Button fullWidth variant="secondary" onClick={connectLedger}>
        Connect a Ledger
      </Button>
      {!firstWallet && defaultSeed && (
        <Button
          fullWidth
          variant="secondary"
          onClick={() =>
            navigate({
              name: 'add-miniscript',
              parentWalletId: defaultSeed.id,
              allowSeedSwitch: true,
            })
          }
        >
          Create or join vault / multisig
        </Button>
      )}
      <Button fullWidth variant="ghost" onClick={() => importWallet('import-private-key')}>
        Import private key
      </Button>
      {error && <Notice>{error}</Notice>}
    </>
  )

  if (!firstWallet) {
    return (
      <Screen title="Add wallet">
        <div class="flex flex-col gap-2">{actions}</div>
      </Screen>
    )
  }

  return (
    <HeroLayout
      mark={<SaffronMark size={48} />}
      title="Saffron"
      description="A Bitcoin wallet with a home for your inscriptions."
      actions={actions}
    />
  )
}
