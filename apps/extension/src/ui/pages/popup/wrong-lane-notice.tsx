import { Button, Notice } from '@saffron/ui'
import { useState } from 'preact/hooks'
import type { SnapshotUtxo } from '../../../shared/wallet-types'
import { errorMessage, perform, syncWallet } from '../../stores/app'
import { currentScreen, navigateFrom } from '../../stores/navigation'
import { ordinalsPreset } from './send/ordinals-preset'

// An inscription on a payment address: Lock keeps its coin out of sends, and Move sends it to the
// wallet's ordinals address.
export function WrongLaneNotice({
  coin,
  inscriptionId,
}: {
  coin: SnapshotUtxo
  inscriptionId: string
}) {
  const [working, setWorking] = useState<'lock' | 'move' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const exposed = coin.protectionReasons.length === 0

  if (coin.role !== 'receive' && coin.role !== 'change') return null

  async function run(action: 'lock' | 'move', step: () => Promise<void>) {
    setWorking(action)
    setError(null)

    try {
      await step()
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setWorking(null)
    }
  }

  const lock = () =>
    run('lock', async () => {
      await perform('utxo.setLocked', { outpoint: coin.outpoint, locked: true })
      await syncWallet()
    })
  const move = () =>
    run('move', async () => {
      const origin = currentScreen.value

      navigateFrom(origin, {
        name: 'send-inscription',
        inscriptionId,
        preset: await ordinalsPreset(null),
      })
    })

  return (
    <section aria-label="Payment address" class="flex flex-col gap-2">
      <Notice tone={exposed ? 'warning' : 'info'}>
        {exposed
          ? 'On a payment address, so sends could spend it. Lock it or move it.'
          : 'On a payment address. Move it to your protected address.'}
      </Notice>
      <div class={`grid gap-2 ${exposed ? 'grid-cols-2' : 'grid-cols-1'}`}>
        {exposed && (
          <Button
            size="small"
            variant="secondary"
            loading={working === 'lock'}
            disabled={working !== null}
            onClick={lock}
          >
            Lock coin
          </Button>
        )}
        <Button
          size="small"
          variant="secondary"
          loading={working === 'move'}
          disabled={working !== null}
          onClick={move}
        >
          Move to protected address
        </Button>
      </div>
      {error && <Notice>{error}</Notice>}
    </section>
  )
}
