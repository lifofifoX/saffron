import type { ProtectionReason } from '@saffron/core'
import { Button, inscriptionNoun } from '@saffron/ui'
import type { SnapshotInscription, SnapshotUtxo } from '../../../../shared/wallet-types'
import { CoinRowContent } from '../../../components/coin-row'
import { Sheet } from '../../../components/sheet'
import { sendGroupOf } from '../../../format/coin-order'
import { moreInscriptionsMessage, shortInscriptionLabel } from '../../../format/inscriptions'
import { coinLabels } from '../../../stores/app'

const reasonNotes: Record<ProtectionReason, string> = {
  'ordinals-address': "It's on your protected address, which Saffron never spends by default.",
  'user-locked': 'You locked it.',
  inscription: 'This wallet keeps coins carrying inscriptions out of sends.',
}

type KeptCoinSheetProps = {
  coin: SnapshotUtxo | null
  inscriptions: readonly SnapshotInscription[]
  onConfirm: (coin: SnapshotUtxo) => void
  onClose: () => void
}

// Picking a coin Send keeps says why it does, and everything known to be on it.
export function KeptCoinSheet({ coin, inscriptions, onConfirm, onClose }: KeptCoinSheetProps) {
  const title =
    coin && sendGroupOf(coin) === 'available' ? 'Spend a pending coin?' : 'Spend a protected coin?'

  return (
    <Sheet open={coin !== null} title={title} onClose={onClose}>
      {coin && <CoinContents coin={coin} inscriptions={inscriptions} />}
      <div class="grid grid-cols-2 gap-2">
        <Button type="button" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="button" onClick={() => coin && onConfirm(coin)}>
          Spend this coin
        </Button>
      </div>
    </Sheet>
  )
}

function CoinContents({
  coin,
  inscriptions,
}: {
  coin: SnapshotUtxo
  inscriptions: readonly SnapshotInscription[]
}) {
  const carries = coin.inscriptionCount > 0

  return (
    <div class="flex flex-col gap-3 text-sm leading-relaxed">
      <span class="flex rounded-group bg-surface-raised px-3 py-2.5">
        <CoinRowContent
          utxo={coin}
          inscriptions={inscriptions}
          label={coinLabels.value[coin.outpoint]}
          detailed
        />
      </span>
      {inscriptions.length > 0 && (
        <p class="flex flex-wrap gap-x-2 text-xs font-medium text-accent-strong">
          {inscriptions.map((inscription) => (
            <span key={inscription.id}>{shortInscriptionLabel(inscription)}</span>
          ))}
          {coin.inscriptionCount > inscriptions.length && (
            <span class="font-normal text-content-muted">
              {moreInscriptionsMessage(coin.inscriptionCount - inscriptions.length)}
            </span>
          )}
        </p>
      )}
      {sendGroupOf(coin) === 'protected' && (
        <p>{coin.protectionReasons.map((reason) => reasonNotes[reason]).join(' ')}</p>
      )}
      {coin.pending && <p>{pendingNote(coin)}</p>}
      {coin.inscriptionCount > 0 && (
        <p>
          ord reports {coin.inscriptionCount.toLocaleString('en-US')}{' '}
          {inscriptionNoun(coin.inscriptionCount)} on it, listed above.
        </p>
      )}
      <p class={carries || coin.pending ? 'font-medium text-warning' : 'text-content-muted'}>
        {spendingNote(coin, carries)}
      </p>
    </div>
  )
}

// A coinbase too young to spend counts no confirmations either.
function pendingNote(coin: SnapshotUtxo): string {
  return coin.confirmations === 0
    ? "It isn't confirmed yet, so ord can't say what it holds."
    : "ord hasn't indexed it yet, so Saffron can't tell what it holds."
}

function spendingNote(coin: SnapshotUtxo, carries: boolean): string {
  if (carries) return 'Spending it can send its inscriptions to the recipient.'
  if (coin.pending)
    return 'If it holds inscriptions, spending it can send them to the recipient or to the fee.'

  return 'ord reports no inscriptions on it.'
}
