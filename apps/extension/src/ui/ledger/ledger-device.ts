import type { AddressChain, InputSignature } from '@saffron/core'
import type { LedgerAccountKeys, StandardLane } from '@saffron/ledger'
import type {
  LedgerMessageApproval,
  LedgerPsbtApproval,
  LedgerSignatures,
} from '../../shared/approval-types'
import type { WalletNetwork } from '../../shared/wallet-types'
import { touchSession } from '../session/user-activity'
import { perform } from '../stores/app'

// The device code loads on first use, so the popup opens without it. Chrome asks which device a
// page may use only in a tab (openTab), and the popup and the side panel then reach the device
// that tab allowed.
const ledger = () => import('@saffron/ledger')

export async function readLedgerKeys(network: WalletNetwork): Promise<LedgerAccountKeys> {
  const { withLedger, standardAccountKeys } = await ledger()

  return withLedger(network, 'pick', standardAccountKeys)
}

export async function showOnLedger(
  lane: StandardLane,
  chain: AddressChain,
  index: number,
  address: string,
): Promise<void> {
  const [{ withLedger, showStandardAddress }, { network, keys }] = await Promise.all([
    ledger(),
    perform('wallet.ledgerKeys', null),
  ])

  await withLedger(network, 'allowed', (session) =>
    showStandardAddress(session, keys, lane, chain, index, address),
  )
}

export async function signOnLedger(
  planId: string,
  recipientChecked: boolean,
  passStarted: (lane: StandardLane, position: number, count: number) => void,
): Promise<InputSignature[]> {
  const [{ withLedger, signStandardPsbt }, request] = await Promise.all([
    ledger(),
    perform('send.ledgerRequest', { planId, recipientChecked }),
  ])

  return withLedger(request.network, 'allowed', (session) =>
    signStandardPsbt(session, request.keys, request.psbtBase64, request.lanes, (lane, position) => {
      touchSession()
      passStarted(lane, position, request.lanes.length)
    }),
  )
}

// A site's request for a Ledger wallet signs on the device in the approval window, and approving
// hands the worker the signatures, which it checks against what it showed.
export async function signPsbtsOnLedger(
  approval: LedgerPsbtApproval,
  passStarted: (psbtPosition: number, lane: StandardLane, position: number, count: number) => void,
): Promise<LedgerSignatures> {
  const { withLedger, signStandardPsbt } = await ledger()

  return withLedger(approval.network, 'allowed', async (session) => {
    const psbts: InputSignature[][] = []

    for (const [psbtPosition, { psbtBase64, lanes }] of approval.psbts.entries()) {
      psbts.push(
        await signStandardPsbt(session, approval.keys, psbtBase64, lanes, (lane, position) => {
          touchSession()
          passStarted(psbtPosition, lane, position, lanes.length)
        }),
      )
    }

    return { kind: 'psbts', psbts }
  })
}

export async function signMessagesOnLedger(
  approval: LedgerMessageApproval,
  messages: readonly string[],
  messageStarted: (position: number) => void,
): Promise<LedgerSignatures> {
  const { withLedger, signStandardMessage } = await ledger()

  return withLedger(approval.network, 'allowed', async (session) => {
    const signatures: string[] = []

    for (const [position, text] of messages.entries()) {
      touchSession()
      messageStarted(position)
      signatures.push(await signStandardMessage(session, approval.keys, approval.path, text))
    }

    return { kind: 'messages', messages: signatures, vaultSession: approval.vaultSession }
  })
}
