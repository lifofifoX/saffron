import { bip322AddressTypesMessage, networks, signsBip322 } from '@saffron/core'
import { ProviderError, providerErrorCodes } from '@saffron/provider'
import type { ApprovalView } from '../../shared/approval-types'
import { messageLedgerApproval } from '../services/ledger-signing'
import type { MessageToSign } from '../services/message-signing'
import { requireSameSession, watchForLock } from '../services/session'
import { isChainFailure } from '../services/site-sync'
import { RequestProblem } from './approvals'
import {
  activeSite,
  type ConnectedWallet,
  checkedPrimary,
  connectProblem,
  notConnectedError,
  scriptWalletMessage,
} from './connections'
import { failureOf } from './site-failures'

type ConnectView = Extract<ApprovalView, { kind: 'connect' }>
type MessageView = Extract<ApprovalView, { kind: 'sign-message' }>

export const ledgerBip322Message =
  "Saffron's Ledger wallets sign Legacy (ECDSA) messages, not BIP-322 ones."

export async function connectView(origin: string): Promise<ConnectView> {
  const lockedSince = watchForLock()
  const { record, network, sites } = await activeSite()
  requireSameSession(lockedSince)
  const problem = connectProblem(record, network)

  if (!record || problem) throw new RequestProblem(problem ?? '', notConnectedError().code)

  return {
    kind: 'connect',
    origin,
    network,
    walletId: record.id,
    walletName: record.name,
    account: sites.includes(origin)
      ? null
      : (await checkedPrimary({ record, network, lockedSince }).catch(refusePrimaryRead)).address,
    problem: null,
  }
}

export async function messageView(origin: string, messages: MessageToSign[]): Promise<MessageView> {
  const wallet = await siteKeyWallet(origin)
  const { record, network } = wallet
  const ordinals = await checkedPrimary(wallet, origin).catch(refusePrimaryRead)
  const { address } = ordinals
  const other = messages.find(
    (message) => message.address !== undefined && message.address !== address,
  )

  if (other) {
    throw new RequestProblem(
      `This site asked to sign with ${other.address}, but Saffron signs messages only with ${address}.`,
    )
  }

  const bip322 = messages.some(({ type }) => type === 'bip322-simple')

  if (bip322 && record.kind === 'ledger') {
    throw new RequestProblem(ledgerBip322Message, providerErrorCodes.unsupported)
  }
  if (bip322 && !signsBip322(address, networks[network])) {
    throw new RequestProblem(bip322AddressTypesMessage)
  }

  return {
    kind: 'sign-message',
    origin,
    network,
    walletId: record.id,
    walletName: record.name,
    address,
    messages: messages.map(({ text, type }) => ({ text, type })),
    ledger: record.kind === 'ledger' ? messageLedgerApproval(record, network, ordinals) : null,
    problem: null,
  }
}

function refusePrimaryRead(error: unknown): never {
  if (isChainFailure(error) || error instanceof ProviderError) {
    throw new RequestProblem(error.message, failureOf(error).code)
  }
  throw error
}

// A window for a connected site's request opens on the wallet it is connected to, or refuses.
export async function siteWallet(origin: string): Promise<ConnectedWallet> {
  const lockedSince = watchForLock()
  const { record, network, sites } = await activeSite()
  requireSameSession(lockedSince)

  if (!record || !sites.includes(origin)) {
    const refusal = notConnectedError()

    throw new RequestProblem(refusal.message, refusal.code)
  }

  return { record, network, lockedSince }
}

// A request that signs with a key: a miniscript wallet's window refuses it once unlocked.
export async function siteKeyWallet(origin: string): Promise<ConnectedWallet> {
  const wallet = await siteWallet(origin)

  if (wallet.record.kind === 'miniscript') {
    throw new RequestProblem(scriptWalletMessage, providerErrorCodes.unsupported)
  }

  return wallet
}
