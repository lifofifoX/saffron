import type { ProposalDraftHandoff, ProposalFeeChoice } from '@saffron/provider'
import type { InscriptionCoin, ProposalDraft } from './new-proposal'

// The inscription a send names, and the coin that carried it when it was picked. A pick holds for
// that coin alone: a read that finds the inscription on another coin, or other inscriptions left
// on this one, asks for a new pick instead of sending whatever it finds.
export type InscriptionPick = {
  inscriptionId: string
  outpoint: string
}

// What the proposal form reads: what it starts from, and what a form filled from Saffron's Send is
// kept as while its wallet's page stays open.
export type ProposalFields = {
  kind: ProposalDraft['send']['kind']
  recipient: string
  amount: string
  sendMax: boolean
  inscription: InscriptionPick | null
  fee: ProposalFeeChoice
  pathIndex: number | null // null until the member picks a path
}

// A pick made in the form names the coin by its first inscription, as the form lists it.
export function pickOf(coin: InscriptionCoin): InscriptionPick {
  return { inscriptionId: coin.inscriptionId, outpoint: coin.outpoint }
}

export function pickedCoin(
  coins: readonly InscriptionCoin[],
  pick: InscriptionPick | null,
): InscriptionCoin | null {
  if (!pick) return null

  return (
    coins.find(
      (coin) => coin.outpoint === pick.outpoint && coin.inscriptions.includes(pick.inscriptionId),
    ) ?? null
  )
}

// The form a payment from Saffron's Send starts as. Send names the inscription its user picked,
// which may not be its coin's first, and the coin it showed it on: the pick was made there, so a
// coin the inscription moved to before the portal first read the chain is none the user saw.
export function fieldsOfHandoff(draft: ProposalDraftHandoff): ProposalFields {
  const { recipient, fee, pathIndex } = draft

  if (draft.kind === 'bitcoin') {
    const { kind, amount, sendMax } = draft

    return { kind, recipient, amount, sendMax, inscription: null, fee, pathIndex }
  }

  const { inscriptionId, outpoint } = draft

  return {
    kind: 'inscription',
    recipient,
    amount: '',
    sendMax: false,
    inscription: { inscriptionId, outpoint },
    fee,
    pathIndex,
  }
}
