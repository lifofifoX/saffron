import { type OutputSpender, outspendsBatchSize } from '@saffron/chain'
import {
  amountLeaving,
  type CheckedTransaction,
  inputOutpoints,
  networks,
  type OwnAddress,
  type OwnReceiveOutput,
  outpointOf,
  planFromTransaction,
  type TransactionPlan,
  transactionIdOf,
  transactionOutputs,
  type WalletUtxo,
} from '@saffron/core'
import {
  pathIndexOf,
  type RawSignature,
  type SpendPath,
  scriptPathOf,
  type WalletAnalysis,
} from '@saffron/miniscript'
import { shortTransactionId } from '@saffron/ui'
import type { WalletNetwork } from '../../shared/wallet-types'
import { loadWalletState, updateAccountState } from '../state/state-store'
import {
  type AccountState,
  accountStateFor,
  type CosignedTransaction,
  type MiniscriptWalletRecord,
} from '../state/wallet-state'
import { requireUnlockedCoins } from './coin-control'
import { reserveLocalPayouts } from './local-payouts'
import { analyzeDescriptor } from './miniscript-analysis'
import { ensureMiniscriptEngine } from './miniscript-engine'
import { cosignMiniscriptPlan } from './miniscript-signing'
import { spentElsewhere } from './pending-spends'
import { checkPlanPreviousTransactions } from './previous-transactions'
import { spentMeanwhileMessage } from './send'
import { requireSameSession } from './session'
import { siteWindow } from './site-window'
import { staleError } from './stale-review'
import {
  addressIsUsed,
  outpointsSpentInBlocks,
  readCoinsSpentInMempool,
  readOutputSpenders,
  readTransaction,
  readTransactionInputs,
  readWalletCoins,
  type WalletCoins,
} from './sync'
import { ownAddressesAtIndexes } from './wallet-addresses'

export type CosignRequest = { network: WalletNetwork; transactionHex: string; path: SpendPath }

// A transaction Saffron rebuilt from its own read of the wallet, ready for the seed to sign.
export type Cosign = {
  txid: string
  network: WalletNetwork
  wallet: MiniscriptWalletRecord
  analysis: WalletAnalysis
  path: SpendPath
  plan: TransactionPlan
  changeIndex: number | null
  ownReceiveOutputs: OwnReceiveOutput[]
  leaving: bigint // inputs less what returns to the wallet
  earlier: CosignedTransaction[] // signed before, can still confirm, and sharing no coin with this one
  replaces: string[] // txids of ones in the mempool or signed before whose every coin this one spends
  drops: string[] // txids in the mempool spending what a replaced one paid, which leave with it
  ended: ReadonlySet<string> // txids of transactions signed before that can no longer confirm
}

export type CosignCheck = { txid: string; problem: string } | (Cosign & { problem: null })

type Candidate = { record: MiniscriptWalletRecord; analysis: WalletAnalysis; pathIndex: number }

// Coins a transaction in the mempool spends, read as they were before it, the transactions in the
// mempool this one replaces, and those spending what they paid.
type Replacing = { spent: WalletUtxo[]; replaces: string[]; drops: string[] }

// A transaction in the mempool this one replaces: the coins it spends, and how many outputs it pays.
type Replaced = { inputs: string[]; outputCount: number }

export const noWalletMessage = 'No miniscript wallet in Saffron has this spend path.'
export const notHeldMessage =
  "No miniscript wallet in Saffron with this spend path holds this transaction's first coin."
export const unsignablePathMessage =
  "This spend path can't be completed: a hash lock beside it could replace one of its signatures."
export const noLocalKeyMessage =
  "This wallet's recovery phrase holds none of the keys on this spend path."
export const sharedChangeMessage =
  'Its change address is the change of a transaction signed earlier that can still confirm, so both could pay it.'
export const changeTakenMessage =
  'Saffron sent from this wallet to this change address meanwhile. Make a new proposal in the portal.'
export const changeUsedMessage =
  'Something paid this change address meanwhile. Check the portal before proposing again.'
export const foreignReplacementMessage =
  "It spends a coin that a transaction in the mempool spends along with coins that aren't this wallet's."
// Saffron keeps what it signed until a block spends one of its coins, also once the portal lets it go,
// so the refusal names it: a transaction spending all of its coins, such as a send of everything
// on the path, is signed.
export function partialReplacementMessage(replaced: string): string {
  return `It spends only some coins of ${shortTransactionId(replaced)}, which can still confirm. A replacement spends every coin of the one it replaces.`
}

// The page names the transaction and the path; everything else comes from Saffron's own reads. A
// replacement for a transaction in the mempool spends coins Esplora no longer lists, so those are
// read as they were before it.
export async function checkCosign({
  network,
  transactionHex,
  path,
}: CosignRequest): Promise<CosignCheck> {
  await ensureMiniscriptEngine()

  const txid = transactionIdOf(transactionHex)
  const inputs = inputOutpoints(transactionHex)
  const [firstInput] = inputs
  const candidates = await walletsWithPath(network, path)

  if (candidates.length === 0) return { txid, problem: noWalletMessage }
  if (!firstInput) return { txid, problem: notHeldMessage }

  for (const candidate of candidates) {
    const coins = await readWalletCoins(candidate.record, network)
    const unspent = new Set(coins.utxos.map(outpointOf))
    const spentInMempool = async (outpoints: string[]) =>
      outpoints.length === 0
        ? []
        : readCoinsSpentInMempool(candidate.record, network, coins, outpoints)
    // The first coin decides which wallet the transaction spends from.
    const first = unspent.has(firstInput) ? [] : await spentInMempool([firstInput])

    if (!unspent.has(firstInput) && first.length === 0) continue

    const problem = pathProblem(candidate)

    if (problem) return { txid, problem }

    const missing = inputs.filter((outpoint) => !unspent.has(outpoint))
    const ownAddress = ownAddressesAtIndexes(coins.addresses, coins.used)
    const replaced = await replacedTransactions(network, inputs, missing, ownAddress)

    if (typeof replaced === 'string') return { txid, problem: replaced }
    if (
      first.length > 0 &&
      ![...replaced.values()].some(({ inputs }) => inputs.includes(firstInput))
    ) {
      return { txid, problem: notHeldMessage }
    }

    const others = new Set(missing.filter((outpoint) => outpoint !== firstInput))
    const replaces = [...replaced.keys()].filter((spender) => spender !== txid)
    const [spent, drops] = await Promise.all([
      spentInMempool(
        [...replaced.values()]
          .flatMap(({ inputs }) => inputs)
          .filter((outpoint) => others.has(outpoint)),
      ),
      droppedTransactions(network, replaced, replaces),
    ])
    const replacing = { spent: [...first, ...spent], replaces, drops }

    return checkWith(candidate, coins, ownAddress, replacing, network, transactionHex, txid)
  }

  return { txid, problem: notHeldMessage }
}

// The transactions in the mempool this one replaces, each with the coins it spends, found from
// the coins this one spends that the read doesn't list. Their spenders are read 50 coins at a
// time, as the search reaches them, and each transaction costs two more reads. The first such
// coin that no transaction in the mempool spends ends the search, and the check then refuses it;
// one that a transaction in the mempool spends along with coins that aren't the wallet's is
// refused here, so junk inputs cost at most two reads. A replacement spends every coin of the
// transaction it replaces.
async function replacedTransactions(
  network: WalletNetwork,
  inputs: readonly string[],
  missing: readonly string[],
  ownAddress: (address: string) => unknown,
): Promise<Map<string, Replaced> | string> {
  const spends = new Set(inputs)
  const left = new Set(missing)
  const spenders = new Map<string, OutputSpender | null>()
  const replaced = new Map<string, Replaced>()

  for (const outpoint of missing) {
    if (!left.has(outpoint)) continue

    if (!spenders.has(outpoint)) {
      const next = missing.filter((other) => left.has(other) && !spenders.has(other))

      for (const [other, spender] of await readOutputSpenders(
        network,
        next.slice(0, outspendsBatchSize),
      )) {
        spenders.set(other, spender)
      }
    }

    const spender = spenders.get(outpoint) ?? null

    if (!spender || spender.blockHeight !== null) return replaced

    const transaction = await readTransaction(network, spender.txid)

    if (!transaction) return replaced
    if (!transaction.inputs.every((input) => input.address !== null && ownAddress(input.address))) {
      return foreignReplacementMessage
    }

    const outpoints = await readTransactionInputs(network, spender.txid)

    if (outpoints.some((other) => !spends.has(other))) {
      return partialReplacementMessage(spender.txid)
    }

    replaced.set(spender.txid, { inputs: outpoints, outputCount: transaction.outputs.length })
    left.delete(outpoint)

    for (const other of outpoints) left.delete(other)
  }

  return replaced
}

// The transactions in the mempool spending what these replaced ones paid, which nodes drop with them.
// One spenders read covers 50 replaced transactions.
async function droppedTransactions(
  network: WalletNetwork,
  replaced: ReadonlyMap<string, Replaced>,
  replaces: readonly string[],
): Promise<string[]> {
  const outputs = replaces.flatMap((spender) =>
    Array.from(
      { length: replaced.get(spender)?.outputCount ?? 0 },
      (_, vout) => `${spender}:${vout}`,
    ),
  )

  if (outputs.length === 0) return []

  const spenders = await readOutputSpenders(network, outputs)

  return [
    ...new Set(
      [...spenders.values()].flatMap((spender) =>
        spender !== null && spender.blockHeight === null ? [spender.txid] : [],
      ),
    ),
  ]
}

// Signs the plan the window showed, then records it, so a later request can warn about it and
// Saffron's own sends leave its change index alone. Records of transactions that can no longer
// confirm go.
export async function signCosign(
  cosign: Cosign,
  lockedSince: () => boolean,
): Promise<RawSignature[]> {
  const state = await loadWalletState()
  const record = state.wallets.find((wallet) => wallet.id === cosign.wallet.id)

  if (record?.kind !== 'miniscript') throw new Error('This wallet was removed from Saffron')

  const accountState = accountStateFor(state, record.id, cosign.network)
  const outpoints = cosign.plan.inputs.map(outpointOf)

  requireUnlockedCoins(accountState, outpoints)

  const scope = { walletId: record.id, network: cosign.network }

  // A send of Saffron's own may have spent one of the coins while the window was open, which
  // Esplora may still list. One the window said this transaction replaces is no surprise.
  if (await spentElsewhere(scope, outpoints, cosign.txid, ...cosign.replaces)) {
    throw staleError(spentMeanwhileMessage, siteWindow)
  }

  if (ownSendTookChange(accountState, cosign.changeIndex)) throw new Error(changeTakenMessage)

  // Another window may have signed a transaction of this wallet meanwhile.
  const live = liveTransactions(accountState.cosigned, cosign.txid, cosign.ended)
  const problem = recordProblem(
    live,
    new Set(cosign.plan.inputs.map(outpointOf)),
    cosign.changeIndex,
  )

  if (problem) throw new Error(problem)

  const change = cosign.plan.outputs.find((output) => output.kind === 'change')

  if (change && (await addressIsUsed(cosign.network, change.address))) {
    throw new Error(changeUsedMessage)
  }

  const signatures = await cosignMiniscriptPlan(record, cosign.plan, cosign.path, lockedSince)
  await reserveLocalPayouts(cosign.network, cosign.plan.outputs, lockedSince)

  await updateAccountState(record.id, cosign.network, (current) => ({
    ...current,
    cosigned: [
      ...current.cosigned.filter(
        (entry) => entry.txid !== cosign.txid && !cosign.ended.has(entry.txid),
      ),
      {
        txid: cosign.txid,
        outpoints: cosign.plan.inputs.map(outpointOf),
        changeIndex: cosign.changeIndex,
        signedAt: Date.now(),
        leaving: cosign.leaving.toString(),
      },
    ],
  }))

  requireSameSession(lockedSince)
  return signatures
}

async function walletsWithPath(network: WalletNetwork, path: SpendPath): Promise<Candidate[]> {
  const wallets = (await loadWalletState()).wallets.filter(
    (wallet): wallet is MiniscriptWalletRecord =>
      wallet.kind === 'miniscript' && wallet.network === network,
  )
  const found = await Promise.all(
    wallets.map(async (record) => {
      const analysis = await analyzeDescriptor(record.descriptor, network)
      const pathIndex = pathIndexOf(analysis, path)

      return pathIndex === null ? [] : [{ record, analysis, pathIndex }]
    }),
  )

  return found.flat()
}

function pathProblem({ record, analysis, pathIndex }: Candidate): string | null {
  const path = analysis.paths[pathIndex] as SpendPath

  if (!analysis.signablePaths.includes(pathIndex)) return unsignablePathMessage
  if (!path.signers.some((group) => group.keys.some((key) => record.localKeys.includes(key)))) {
    return noLocalKeyMessage
  }

  return null
}

async function checkWith(
  { record, analysis, pathIndex }: Candidate,
  coins: WalletCoins,
  ownAddress: (address: string) => OwnAddress | null,
  { spent, replaces, drops }: Replacing,
  network: WalletNetwork,
  transactionHex: string,
  txid: string,
): Promise<CosignCheck> {
  const path = analysis.paths[pathIndex] as SpendPath
  const accountState = accountStateFor(await loadWalletState(), record.id, network)
  const current = await withCurrentChange(coins, ownAddress, network, transactionHex)
  const checked = checkedOrProblem(() =>
    planFromTransaction({
      transactionHex,
      coins: [...coins.utxos, ...spent],
      path: scriptPathOf(path),
      context: {
        lockedOutpoints: new Set(accountState.lockedOutpoints),
        tipHeight: coins.tipHeight,
        tipMedianTime: coins.tipMedianTime,
      },
      network: networks[network],
      ownAddress: current,
    }),
  )

  if (typeof checked === 'string') return { txid, problem: checked }

  if (ownSendTookChange(accountState, checked.changeIndex)) {
    return { txid, problem: changeTakenMessage }
  }

  const inputs = new Set(checked.plan.inputs.map(outpointOf))
  const ended = await endedTransactions(accountState.cosigned, coins, network)
  const live = liveTransactions(accountState.cosigned, txid, ended)
  const problem = recordProblem(live, inputs, checked.changeIndex)

  if (problem) return { txid, problem }

  const earlier = live.filter((entry) => sharedCoins(entry, inputs) === 0)
  const covered = live.filter((entry) => sharedCoins(entry, inputs) === entry.outpoints.length)
  const { plan } = checked

  await checkPlanPreviousTransactions(plan, network)

  return {
    txid,
    problem: null,
    network,
    wallet: record,
    analysis,
    path,
    plan,
    changeIndex: checked.changeIndex,
    ownReceiveOutputs: checked.ownReceiveOutputs,
    leaving: amountLeaving(plan, new Set(checked.ownReceiveOutputs.map(({ output }) => output))),
    earlier,
    replaces: [...new Set([...replaces, ...covered.map((entry) => entry.txid)])],
    drops,
    ended,
  }
}

// A signed transaction can still confirm until a block spends one of its coins. A transaction in
// the mempool spending them may be this one, or one this one replaces.
async function endedTransactions(
  cosigned: readonly CosignedTransaction[],
  coins: WalletCoins,
  network: WalletNetwork,
): Promise<Set<string>> {
  const unspent = new Set(coins.utxos.map(outpointOf))
  const missing = cosigned.flatMap((entry) =>
    entry.outpoints.filter((outpoint) => !unspent.has(outpoint)),
  )
  const spentInBlocks = await outpointsSpentInBlocks(network, missing)

  return new Set(
    cosigned
      .filter((entry) => entry.outpoints.some((outpoint) => spentInBlocks.has(outpoint)))
      .map((entry) => entry.txid),
  )
}

function checkedOrProblem(check: () => CheckedTransaction): CheckedTransaction | string {
  try {
    return check()
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

function liveTransactions(
  cosigned: readonly CosignedTransaction[],
  txid: string,
  ended: ReadonlySet<string>,
): CosignedTransaction[] {
  return cosigned.filter((entry) => entry.txid !== txid && !ended.has(entry.txid))
}

// Of the transactions signed before that can still confirm, this one may spend every coin of
// some, which it replaces, or none of others, whose change it then can't pay too.
function recordProblem(
  live: readonly CosignedTransaction[],
  inputs: ReadonlySet<string>,
  changeIndex: number | null,
): string | null {
  const partly = live.find((entry) => {
    const shared = sharedCoins(entry, inputs)

    return shared > 0 && shared < entry.outpoints.length
  })

  if (partly) return partialReplacementMessage(partly.txid)

  const sharesChange = live.some(
    (entry) =>
      changeIndex !== null && entry.changeIndex === changeIndex && sharedCoins(entry, inputs) === 0,
  )

  return sharesChange ? sharedChangeMessage : null
}

function sharedCoins(entry: CosignedTransaction, inputs: ReadonlySet<string>): number {
  return entry.outpoints.filter((outpoint) => inputs.has(outpoint)).length
}

// Saffron's own sends take change past every index used or reserved, and reserve it, so an index
// at or below the reservation may be one of theirs; they skip the ones a transaction Saffron signed
// holds, so those stay its own, as when a bump of one keeps its change.
function ownSendTookChange(accountState: AccountState, changeIndex: number | null): boolean {
  if (changeIndex === null || changeIndex > accountState.reservedChangeIndex) return false

  return !accountState.cosigned.some((entry) => entry.changeIndex === changeIndex)
}

// Saffron keeps every change index it saw used, also one that only a transaction the mempool has
// since dropped paid, such as one a bump without change replaced, whose index a proposal may pay
// again. So the chain decides whether the change address this one pays is used now; the window of
// addresses the wallet knows stays as it is. Outputs that can't be read are left to the check,
// which refuses them.
async function withCurrentChange(
  coins: WalletCoins,
  ownAddress: (address: string) => OwnAddress | null,
  network: WalletNetwork,
  transactionHex: string,
): Promise<(address: string) => OwnAddress | null> {
  const change = readableOutputs(transactionHex, network)
    .map((output) => ownAddress(output.address))
    .find((own) => own?.role === 'change' && own.used)

  if (!change) return ownAddress

  const { address } = coins.addresses.payment('change', change.index)

  if (await addressIsUsed(network, address)) return ownAddress

  return (candidate) => {
    const own = ownAddress(candidate)

    return own?.role === 'change' && own.index === change.index ? { ...own, used: false } : own
  }
}

function readableOutputs(transactionHex: string, network: WalletNetwork): { address: string }[] {
  try {
    return transactionOutputs(transactionHex, networks[network])
  } catch {
    return []
  }
}
