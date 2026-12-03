import { describeCoinOpening } from '@saffron/ui'
import { shortOutpoint } from '../../shared/outpoint'
import type { SnapshotInscription, SnapshotUtxo } from '../../shared/wallet-types'
import { shortenAddress } from './address'
import { shortInscriptionLabel } from './inscriptions'

export type CoinNote = {
  text: string
  tone: 'muted' | 'ordinals' | 'warning' | 'success'
  address?: boolean // a labelled coin's address: the last note, and the one that gives way
}

export type CoinHolding = 'bitcoin' | 'inscriptions'

export type CoinSummary = {
  holding: CoinHolding // what the coin's square shows
  title: string
  titleIsAddress: boolean
  more: number // inscriptions beyond the one the title names
  locked: boolean // shown as a lock beside the title
  notes: CoinNote[] // only what sets the coin apart, in one line under the title
  outpoint: string | null // short, under the amount, where it always fits; detailed rows only
}

type Holdings = { text: string; more: number; tone: CoinNote['tone'] }

// Receive coins stay quiet on their lane, as Home lists them; change coins say so in Send.
const laneNames: Partial<Record<SnapshotUtxo['role'], string>> = {
  change: 'Change',
}

// The snapshot's inscriptions, by the coin each sits on.
export function inscriptionsByCoin(
  inscriptions: readonly SnapshotInscription[],
): Map<string, SnapshotInscription[]> {
  const byCoin = new Map<string, SnapshotInscription[]>()

  for (const inscription of inscriptions) {
    const existing = byCoin.get(inscription.outpoint)

    if (existing) existing.push(inscription)
    else byCoin.set(inscription.outpoint, [inscription])
  }

  return byCoin
}

// A coin on an ordinals address, or in a single-address wallet, shares its address with others,
// so the address doesn't tell it apart.
export function sharesAddress(utxo: SnapshotUtxo): boolean {
  return utxo.role === 'ordinals' || utxo.role === 'single'
}

// A coin in a list, told apart by its label, else by what it holds where coins share an address,
// else by its address. Detailed adds its lane and its outpoint, which Send's coin list
// shows for the refusals that name coins by it.
export function summarizeCoin(
  utxo: SnapshotUtxo,
  inscriptions: readonly SnapshotInscription[],
  label: string | undefined,
  detailed: boolean,
  tipHeight?: number,
): CoinSummary {
  const holdings = holdingsOf(utxo, inscriptions)
  const shared = sharesAddress(utxo)
  const titledByHoldings = label === undefined && shared && holdings !== null
  const lane = detailed ? laneNames[utxo.role] : undefined
  const notes: CoinNote[] = [
    ...(lane ? [muted(lane)] : []),
    ...(holdings && !titledByHoldings ? [holdingsNote(holdings)] : []),
    ...statusNotes(utxo, tipHeight),
    ...(label && !shared ? [{ ...muted(shortenAddress(utxo.address)), address: true }] : []),
  ]

  return {
    holding: holdingOf(utxo),
    title: label ?? (titledByHoldings ? holdings.text : shortenAddress(utxo.address)),
    titleIsAddress: label === undefined && !titledByHoldings,
    more: titledByHoldings ? holdings.more : 0,
    locked: utxo.protectionReasons.includes('user-locked'),
    notes,
    outpoint: detailed ? shortOutpoint(utxo.outpoint) : null,
  }
}

// What a coin's sheet says under its amount: what it holds, unless the sheet lists its inscriptions,
// and whether it is kept out of sends or still pending. A lock shows as an icon beside the amount;
// the label, address and outpoint have rows of their own, and when another spend path can move the
// coin is a sentence too long for this line.
export function sheetNotes(
  utxo: SnapshotUtxo,
  inscriptions: readonly SnapshotInscription[],
): CoinNote[] {
  const holdings = inscriptions.length === 0 ? holdingsOf(utxo, inscriptions) : null

  return [...(holdings ? [holdingsNote(holdings)] : []), ...keptNotes(utxo, true)]
}

// What keeps a coin out of sends: the user's lock, or what it holds. In both Coins and Send,
// coins on the ordinals address already sit under Protected, so only a coin's own sheet says so.
function protectionLabel(utxo: SnapshotUtxo, showOrdinalsProtection: boolean): string | null {
  if (utxo.protectionReasons.includes('user-locked')) return 'Locked'
  if (!showOrdinalsProtection && utxo.role === 'ordinals') return null

  return utxo.protectionReasons.length > 0 ? 'Protected' : null
}

function holdingOf(utxo: SnapshotUtxo): CoinHolding {
  return utxo.inscriptionCount > 0 ? 'inscriptions' : 'bitcoin'
}

function holdingsOf(
  utxo: SnapshotUtxo,
  inscriptions: readonly SnapshotInscription[],
): Holdings | null {
  const [first] = inscriptions

  if (first) {
    return { text: shortInscriptionLabel(first), more: utxo.inscriptionCount - 1, tone: 'ordinals' }
  }

  if (utxo.inscriptionCount > 0) {
    const text = `${utxo.inscriptionCount.toLocaleString('en-US')} inscriptions`

    return { text, more: 0, tone: 'ordinals' }
  }

  if (utxo.strayBitcoin) return { text: 'Plain bitcoin', more: 0, tone: 'muted' }

  return null
}

function holdingsNote({ text, more, tone }: Holdings): CoinNote {
  return { text: more > 0 ? `${text} +${more}` : text, tone }
}

function keptNotes(utxo: SnapshotUtxo, showOrdinalsProtection: boolean): CoinNote[] {
  const protection = protectionLabel(utxo, showOrdinalsProtection)

  return [
    ...(protection === 'Protected' ? [{ text: protection, tone: 'success' as const }] : []),
    ...(utxo.pending ? [{ text: 'Pending', tone: 'warning' as const }] : []),
  ]
}

function statusNotes(utxo: SnapshotUtxo, tipHeight?: number): CoinNote[] {
  return [
    ...keptNotes(utxo, false),
    ...(utxo.opensIn
      ? [
          {
            text: describeCoinOpening(utxo.opensIn, tipHeight),
            tone: utxo.openingDue ? ('warning' as const) : ('muted' as const),
          },
        ]
      : []),
  ]
}

function muted(text: string): CoinNote {
  return { text, tone: 'muted' }
}
