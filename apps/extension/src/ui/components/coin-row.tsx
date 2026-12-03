import { BitcoinIcon, formatBitcoin, LockIcon, NumberSignIcon } from '@saffron/ui'
import type { ComponentChildren } from 'preact'
import type { SnapshotInscription, SnapshotUtxo } from '../../shared/wallet-types'
import { type CoinHolding, type CoinNote, summarizeCoin } from '../format/coin-summary'
import { InscriptionIcon } from './inscription-media'
import { MarkTile, type TileTone, tileSizes } from './mark-tile'

const noteTones: Record<CoinNote['tone'], string> = {
  muted: 'text-content-muted',
  ordinals: 'font-medium text-ordinals',
  warning: 'text-warning',
  success: 'text-success',
}

type HoldingTile = { tone: TileTone; mark: (size: number) => ComponentChildren }

// Each mark is drawn, not typed, so it looks the same whatever fonts the computer has.
const holdingTiles: Record<CoinHolding, HoldingTile> = {
  bitcoin: { tone: 'bitcoin', mark: (size) => <BitcoinIcon size={size} /> },
  inscriptions: { tone: 'ordinals', mark: (size) => <NumberSignIcon size={size} /> },
}

type CoinRowContentProps = {
  utxo: SnapshotUtxo
  inscriptions: readonly SnapshotInscription[] // the ones the snapshot keeps for this coin
  label: string | undefined
  detailed?: boolean
  tipHeight?: number | undefined
}

// A coin as lists show it: a square for what it holds, what it is, and its amount to the sat on
// the right, where every amount lines up, over its short outpoint in a detailed row.
export function CoinRowContent({
  utxo,
  inscriptions,
  label,
  detailed = false,
  tipHeight,
}: CoinRowContentProps) {
  const { holding, title, titleIsAddress, more, locked, notes, outpoint } = summarizeCoin(
    utxo,
    inscriptions,
    label,
    detailed,
    tipHeight,
  )

  return (
    <span class="flex min-w-0 flex-1 items-center gap-3">
      <CoinTile holding={holding} inscription={inscriptions[0]} />
      <span class="flex min-w-0 flex-1 flex-col gap-0.5">
        <span class="flex min-w-0 items-center gap-1.5">
          <span
            class={`truncate ${titleIsAddress ? 'font-mono text-[13px]' : 'text-sm font-medium'}`}
            title={titleIsAddress ? utxo.address : undefined}
            data-testid={label ? 'coin-label' : undefined}
          >
            {title}
          </span>
          {more > 0 && (
            <span class="shrink-0 text-xs text-content-muted tabular-nums">
              +{more.toLocaleString('en-US')}
            </span>
          )}
          {locked && (
            <span class="shrink-0 text-content-muted" title="Locked" data-testid="coin-locked">
              <LockIcon size={12} />
              <span class="sr-only">Locked</span>
            </span>
          )}
        </span>
        <CoinNotes notes={notes} />
      </span>
      <span class="flex shrink-0 flex-col items-end gap-0.5">
        <CoinAmount sats={BigInt(utxo.value)} />
        {outpoint && (
          <span class="font-mono text-[11px] text-content-muted" data-testid="coin-outpoint">
            {outpoint}
          </span>
        )}
      </span>
    </span>
  )
}

// What sets a coin apart, in one line: each note in the colour of what it says. A labelled coin's
// address gives way first, cut short with an ellipsis, so it never pushes out what the coin holds
// or what keeps it waiting. Notes too long for the line without it are still cut at the line's end.
export function CoinNotes({ notes }: { notes: readonly CoinNote[] }) {
  if (notes.length === 0) return null

  return (
    <span class="flex min-w-0 gap-2 overflow-hidden text-xs whitespace-nowrap">
      {notes.map((note) => (
        <span
          key={note.text}
          class={`${noteTones[note.tone]} ${note.address ? 'min-w-0 truncate font-mono text-[11px]' : 'shrink-0'}`}
        >
          {note.text}
        </span>
      ))}
    </span>
  )
}

type CoinTileProps = {
  holding: CoinHolding
  inscription: SnapshotInscription | undefined // drawn in the square when it's an image
  size?: keyof typeof tileSizes
}

// The square for what a coin holds, as its row and its sheet show it.
export function CoinTile({ holding, inscription, size = 'row' }: CoinTileProps) {
  const tile = holdingTiles[holding]

  return (
    <MarkTile tone={tile.tone} size={size}>
      {inscription ? (
        <InscriptionIcon key={inscription.id} inscription={inscription} />
      ) : (
        tile.mark(tileSizes[size].mark)
      )}
    </MarkTile>
  )
}

type CoinAmountProps = {
  sats: bigint
  textClass?: string
  signed?: boolean // a plus before an amount that came in, as Activity shows it
}

export function CoinAmount({ sats, textClass = 'text-sm', signed = false }: CoinAmountProps) {
  return (
    <span class={`shrink-0 font-semibold tabular-nums ${textClass}`} data-testid="coin-amount">
      {amountSign(sats, signed)}
      {formatBitcoin(sats < 0n ? -sats : sats)}
    </span>
  )
}

// An amount that went out leads with a minus sign, as wide as the plus of one that came in, not
// with a hyphen.
function amountSign(sats: bigint, signed: boolean): string {
  if (sats < 0n) return '\u2212'

  return signed && sats > 0n ? '+' : ''
}
