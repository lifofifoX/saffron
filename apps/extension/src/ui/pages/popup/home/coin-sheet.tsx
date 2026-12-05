import {
  Button,
  CloseIcon,
  CopyIconButton,
  describeCoinOpening,
  describeOpeningEstimate,
  ExplorerLink,
  LockIcon,
  Notice,
  outputUrl,
} from '@saffron/ui'
import { useEffect, useState } from 'preact/hooks'
import { maximumCoinLabelLength } from '../../../../shared/coin-labels'
import { shortOutpoint } from '../../../../shared/outpoint'
import type { SnapshotInscription, SnapshotUtxo } from '../../../../shared/wallet-types'
import { AmountHeading } from '../../../components/amount-heading'
import { CoinNotes, CoinTile } from '../../../components/coin-row'
import { Fact, FactList } from '../../../components/fact-list'
import { InlineField } from '../../../components/inline-field'
import { Sheet } from '../../../components/sheet'
import { shortenAddress } from '../../../format/address'
import { sheetNotes, summarizeCoin } from '../../../format/coin-summary'
import { moreInscriptionsMessage, shortInscriptionLabel } from '../../../format/inscriptions'
import {
  coinLabels,
  errorMessage,
  perform,
  refreshAppState,
  snapshot,
  syncWallet,
} from '../../../stores/app'
import { navigate } from '../../../stores/navigation'

type CoinSheetProps = {
  coin: SnapshotUtxo | null // closed without one
  inscriptions: readonly SnapshotInscription[]
  onClose: () => void
}

// One coin in full: its amount, where it is, what it holds, its label, and its lock.
export function CoinSheet({ coin, inscriptions, onClose }: CoinSheetProps) {
  const summary = coin
    ? summarizeCoin(coin, inscriptions, coinLabels.value[coin.outpoint], false)
    : null

  return (
    <Sheet
      open={coin !== null}
      title={summary?.title ?? 'Coin'}
      heading={
        coin && summary ? (
          <AmountHeading
            mark={
              <CoinTile holding={summary.holding} inscription={inscriptions[0]} size="heading" />
            }
            sats={BigInt(coin.value)}
            aside={summary.locked && <LockMark />}
          >
            <CoinNotes notes={sheetNotes(coin, inscriptions)} />
          </AmountHeading>
        ) : undefined
      }
      onClose={onClose}
    >
      {coin && (
        <CoinSheetContents
          key={coin.outpoint}
          coin={coin}
          inscriptions={inscriptions}
          onClose={onClose}
        />
      )}
    </Sheet>
  )
}

function LockMark() {
  return (
    <span class="text-content-muted" title="Locked" data-testid="coin-sheet-locked">
      <LockIcon size={16} />
      <span class="sr-only">Locked</span>
    </span>
  )
}

function CoinSheetContents({
  coin,
  inscriptions,
  onClose,
}: {
  coin: SnapshotUtxo
  inscriptions: readonly SnapshotInscription[]
  onClose: () => void
}) {
  const [error, setError] = useState<string | null>(null)
  const [labelling, setLabelling] = useState(false)
  const [locking, setLocking] = useState(false)
  const label = coinLabels.value[coin.outpoint]
  const locked = coin.protectionReasons.includes('user-locked')
  const notListed = coin.inscriptionCount - inscriptions.length
  const syncedAt = snapshot.value?.syncedAt
  const network = snapshot.value?.network
  // A coin the user locked can be unlocked; one kept out by what it holds needs no lock.
  const lockable = locked || coin.protectionReasons.length === 0

  useEffect(() => {
    setError(null)
  }, [syncedAt])

  async function toggleLock() {
    setLocking(true)
    setError(null)

    try {
      await perform('utxo.setLocked', { outpoint: coin.outpoint, locked: !locked })
      await syncWallet()
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setLocking(false)
    }
  }

  async function saveLabel(saved: string) {
    setError(null)

    try {
      await perform('utxo.setLabel', { outpoint: coin.outpoint, label: saved })
      await refreshAppState()
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setLabelling(false)
    }
  }

  return (
    <div class="flex flex-col gap-4 pt-1">
      <FactList>
        <Fact label="Address">
          <span class="truncate font-mono" title={coin.address}>
            {shortenAddress(coin.address)}
          </span>
          <CopyIconButton value={coin.address} label="Copy address" />
        </Fact>
        <Fact label="Outpoint">
          <span class="truncate font-mono" title={coin.outpoint}>
            <ExplorerLink url={network ? outputUrl(network, coin.outpoint) : null}>
              {shortOutpoint(coin.outpoint)}
            </ExplorerLink>
          </span>
        </Fact>
        {inscriptions.length > 0 && (
          <Fact label="Inscriptions">
            <span class="flex flex-wrap justify-end gap-x-2 gap-y-0.5">
              {inscriptions.map((inscription) => (
                <button
                  key={inscription.id}
                  type="button"
                  onClick={() => {
                    // Home stays on the page behind the inscription, and its sheet would stay
                    // open over it.
                    onClose()
                    navigate({ name: 'inscription', inscriptionId: inscription.id })
                  }}
                  class="font-semibold tabular-nums text-ordinals hover:underline"
                >
                  {shortInscriptionLabel(inscription)}
                </button>
              ))}
              {notListed > 0 && (
                <span class="text-content-muted">{moreInscriptionsMessage(notListed)}</span>
              )}
            </span>
          </Fact>
        )}
        <Fact label="Label">
          {labelling ? (
            <InlineField
              label="Coin label"
              value={label ?? ''}
              maxLength={maximumCoinLabelLength}
              placeholder="Where it came from, what it's for"
              textClass="text-[13px]"
              onSave={saveLabel}
              onCancel={() => setLabelling(false)}
            />
          ) : (
            <>
              <button
                type="button"
                onClick={() => setLabelling(true)}
                class={`min-w-0 truncate hover:underline ${label ? '' : 'font-semibold text-accent-strong'}`}
              >
                {label ?? 'Add label'}
              </button>
              {label && (
                <button
                  type="button"
                  aria-label="Remove label"
                  title="Remove label"
                  onClick={() => saveLabel('')}
                  class="flex size-6 shrink-0 items-center justify-center text-content-muted hover:text-danger"
                >
                  <CloseIcon size={14} />
                </button>
              )}
            </>
          )}
        </Fact>
      </FactList>

      {coin.opensIn && (
        <div class="flex flex-col gap-0.5 text-xs">
          <p class={coin.openingDue ? 'text-warning' : 'text-content-muted'}>
            {describeCoinOpening(coin.opensIn, snapshot.value?.tipHeight)}
          </p>
          {describeOpeningEstimate(coin.opensIn) && (
            <p class="text-content-muted">{describeOpeningEstimate(coin.opensIn)}</p>
          )}
        </div>
      )}
      {error && <Notice>{error}</Notice>}
      {lockable && (
        <Button variant="secondary" fullWidth loading={locking} onClick={toggleLock}>
          {locked ? 'Unlock coin' : 'Lock coin'}
        </Button>
      )}
    </div>
  )
}
