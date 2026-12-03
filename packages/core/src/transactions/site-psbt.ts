import { hex } from '@scure/base'
import { Script, Transaction } from '@scure/btc-signer'
import { getPrevOut } from '@scure/btc-signer/transaction.js'
import { type OutputType, parseAddress } from '../addresses/parse'
import { addressOfScript, type BareScript, bareScriptOf } from '../addresses/script-address'
import type { BitcoinNetwork } from '../networks'
import {
  carriesInscriptions,
  inscriptionCoinProblem,
  inscriptionSendMessages,
  type SpendContext,
  spendProblem,
} from '../utxos/protection'
import { outpointOf, type ScriptType, type WalletUtxo } from '../utxos/types'
import { maximumInscriptionsPerCoin } from '../utxos/wallet-coin'
import { inputUpdate } from './psbt'
import {
  AssetAtRiskError,
  type AssetRisk,
  assetRiskMessage,
  assetRiskWords,
  findAssetRisks,
  type SatFlowInput,
  traceSatFlow,
} from './sat-flow'
import {
  defaultSighash,
  type SignatureCommitment,
  sighashCommitment,
  sighashMessages,
} from './sighash'
import {
  leastVirtualSize,
  maximumFeeRate,
  maximumStandardVirtualSize,
  minimumFeeRate,
  oversizedMessage,
} from './size'
import type { OwnAddress } from './transaction-check'

// A site's PSBT, which Saffron signs only after its own review (signPsbt in provider-spec.md).
// Saffron trusts nothing the PSBT says about its own coins: it signs the coins of its latest read,
// with the fields it writes itself, and reads every input it doesn't sign from its funding
// transaction.

export type ToSignInput = {
  index: number
  address?: string
  publicKey?: string // 33-byte compressed, or x-only for Taproot
  sighashTypes?: readonly number[] // allowed for this input
}

export type SigningInput = { index: number; coin: WalletUtxo; sighashType: number }

export type SitePsbt = {
  psbt: Uint8Array
  txid: string // of the unsigned transaction
  commitment: SignatureCommitment
  signing: SigningInput[]
  otherInputs: { index: number; outpoint: string }[] // every input Saffron doesn't sign
}

// The coin of an input Saffron doesn't sign as Saffron read it: from its funding transaction, which
// hashes to its txid, and its inscriptions from ord, null while ord hasn't indexed it.
export type PreviousOutput = { value: bigint; scriptPubKey: string; inscriptions: string[] | null }

export type ReviewedInput = {
  index: number
  outpoint: string
  value: bigint | null // unknown for another's coin under a listing, which doesn't commit to it
  address: string | null
  own: boolean
  signs: boolean
  inscriptions: string[] | null
}

export type ReviewedOutput = {
  index: number
  address: string | null
  script: BareScript | null // of an output with no address
  value: bigint
  own: OwnAddress['role'] | null
  inscriptions: string[] // that land here whole, from the inputs Saffron could read: the first few
  inscriptionCount: number // all of them, listed or not
}

export type PsbtListing = {
  input: number
  outpoint: string
  value: bigint
  inscriptions: string[]
  inscriptionCount: number
  payment: { output: number; address: string | null; value: bigint; own: OwnAddress['role'] | null }
}

// The inscriptions of one of the wallet's coins that a whole signature spends, by the input whose
// coin carries them: the coin's first few, and how many in all.
export type SpentInscriptions = {
  input: number
  inscriptions: string[]
  inscriptionCount: number
}

export type SignedSitePsbt = {
  psbt: Uint8Array
  completed: { transactionHex: string; txid: string } | null // a whole transaction, finalized
}

export type SitePsbtReview = {
  txid: string
  commitment: SignatureCommitment
  inputs: ReviewedInput[]
  outputs: ReviewedOutput[]
  listings: PsbtListing[]
  fee: bigint | null
  feeRate: number | null // for a whole signature, erring high
  leaving: bigint | null // what Saffron's coins lose to others; negative when the wallet gains
  leavingInscriptions: SpentInscriptions[] // the wallet's own that go to someone else
  // the wallet's own that stay in it, but that the inputs Saffron doesn't sign can give children
  possibleParents: SpentInscriptions[]
  // the wallet's own that go to one of its payment addresses, where a payment can spend them
  unprotectedInscriptions: SpentInscriptions[]
  // about the user's coins: two at most for each that Saffron signs, and one for each other wallet
  ownNotices: string[]
  otherNotices: string[] // about the coins of the other inputs: one for each kind at most
}

export const nothingToSignMessage = 'Nothing in this PSBT is for Saffron to sign.'

// Another's P2SH coin may hold any script, so it counts as a bare input, as unknown types do.
const keyScriptTypes: Partial<Record<OutputType, ScriptType>> = {
  p2tr: 'p2tr',
  p2wpkh: 'p2wpkh',
  p2pkh: 'p2pkh',
}

export function readPsbt(psbt: Uint8Array): Transaction {
  try {
    return Transaction.fromPSBT(psbt)
  } catch (error) {
    throw new Error(`This PSBT can't be read: ${error instanceof Error ? error.message : error}`)
  }
}

// Which inputs Saffron signs, and how: only coins of its latest read, each under its spend rules,
// with one kind of signature for the whole PSBT.
export function readSitePsbt({
  psbt,
  toSign,
  coins,
}: {
  psbt: Uint8Array
  toSign: readonly ToSignInput[] | null
  coins: readonly WalletUtxo[]
}): SitePsbt {
  const transaction = readPsbt(psbt)
  const byOutpoint = new Map(coins.map((coin) => [outpointOf(coin), coin]))
  const inputs = range(transaction.inputsLength).map((index) => {
    const input = transaction.getInput(index)

    if (!input.txid || input.index === undefined) throw new Error(`Input ${index} has no coin`)

    const outpoint = `${hex.encode(input.txid)}:${input.index}`

    return { index, outpoint, coin: byOutpoint.get(outpoint) ?? null }
  })

  if (new Set(inputs.map(({ outpoint }) => outpoint)).size !== inputs.length) {
    throw new Error('This PSBT spends a coin twice')
  }

  const asked = toSign ?? inputs.filter(({ coin }) => coin).map(({ index }) => ({ index }))

  if (new Set(asked.map(({ index }) => index)).size !== asked.length) {
    throw new Error('toSignInputs names an input twice')
  }

  const signing = asked.map((request) => signingInput(transaction, inputs, request))

  if (signing.length === 0) throw new Error(nothingToSignMessage)

  const commitments = new Set(
    signing.map(({ coin, sighashType }) => commitmentOf(coin, sighashType)),
  )

  if (commitments.size > 1) throw new Error(sighashMessages.mixed)

  const commitment = [...commitments][0] as SignatureCommitment

  if (commitment === 'whole') checkRelaySize(transaction, inputs)

  const signed = new Set(signing.map(({ index }) => index))

  return {
    psbt,
    txid: transaction.id,
    commitment,
    signing,
    otherInputs: inputs
      .filter(({ index }) => !signed.has(index))
      .map(({ index, outpoint }) => ({ index, outpoint })),
  }
}

// A whole transaction no node would relay is refused before Saffron reads its other inputs' coins
// or traces its SATS, at the least each of those inputs takes.
function checkRelaySize(transaction: Transaction, inputs: { coin: WalletUtxo | null }[]): void {
  const virtualSize = leastVirtualSize({
    inputs: inputs.map(({ coin }) => coin?.spend ?? null),
    outputScripts: range(transaction.outputsLength).map(
      (index) => transaction.getOutput(index).script ?? new Uint8Array(),
    ),
  })

  if (virtualSize > maximumStandardVirtualSize) throw new Error(oversizedMessage(virtualSize))
}

function signingInput(
  transaction: Transaction,
  inputs: { index: number; outpoint: string; coin: WalletUtxo | null }[],
  request: ToSignInput,
): SigningInput {
  const entry = inputs[request.index]

  if (!entry) throw new Error(`toSignInputs names input ${request.index}, which this PSBT lacks`)

  const { coin, index, outpoint } = entry

  if (!coin) throw new Error(`Input ${index} (${outpoint}) isn't a coin of this wallet`)
  if (coin.spend.kind !== 'key') throw new Error(`Input ${index} is a miniscript coin`)
  if (request.address !== undefined && request.address !== coin.address) {
    throw new Error(`Input ${index} isn't at ${request.address}`)
  }
  if (request.publicKey !== undefined && !isCoinKey(request.publicKey, coin.spend.publicKey)) {
    throw new Error(`Input ${index} isn't signed by ${request.publicKey}`)
  }

  const taproot = isTaproot(coin)
  const sighashType = transaction.getInput(index).sighashType ?? defaultSighash(taproot)

  if (request.sighashTypes && !request.sighashTypes.includes(sighashType)) {
    throw new Error(
      `Input ${index} asks for sighash ${sighashType}, which toSignInputs doesn't allow`,
    )
  }

  const commitment = sighashCommitment(sighashType, taproot)

  if (commitment !== 'whole' && commitment !== 'listing') throw new Error(commitment)

  return { index, coin, sighashType }
}

function commitmentOf(coin: WalletUtxo, sighashType: number): SignatureCommitment {
  return sighashCommitment(sighashType, isTaproot(coin)) as SignatureCommitment
}

function isCoinKey(given: string, coinKey: string): boolean {
  return given === coinKey || given === coinKey.slice(2)
}

export type SitePsbtCheck = {
  previousOutputs: ReadonlyMap<string, PreviousOutput> // of the inputs it doesn't sign, for whole
  context: SpendContext
  network: BitcoinNetwork
  ownAddress: (address: string) => OwnAddress | null
  otherWalletName: (address: string) => string | null // of the user's other wallet it belongs to
}

// What the window shows. A listing signature is reviewed alone: it lets anyone take the coin by
// paying the output at its index, whatever else the PSBT holds. A whole signature fixes the
// transaction, so its fee, its sat-flow and where every inscription lands are known.
export function reviewSitePsbt(site: SitePsbt, check: SitePsbtCheck): SitePsbtReview {
  const transaction = readPsbt(site.psbt)
  const signed = new Map(site.signing.map((entry) => [entry.index, entry]))
  const whole = site.commitment === 'whole'
  const signsTaproot = site.signing.some(({ coin }) => isTaproot(coin))

  for (const { index, coin } of site.signing) assertSpendable(index, coin, check.context)

  const inputs = range(transaction.inputsLength).map((index): ReviewedInput => {
    const input = transaction.getInput(index)
    const outpoint = `${hex.encode(input.txid ?? new Uint8Array())}:${input.index}`
    const coin = signed.get(index)?.coin ?? null
    const previous = coin
      ? { value: coin.value, scriptPubKey: coin.scriptPubKey, inscriptions: coin.inscriptions }
      : (check.previousOutputs.get(outpoint) ?? null)

    if (!previous && whole) throw new Error(`Saffron couldn't read the coin of input ${index}`)
    if (!coin && !whole && signsTaproot) assertCarriesCoin(index, input)
    if (previous) assertClaimedOutput(index, input.witnessUtxo, previous)

    const address = previous
      ? addressOfScript(hex.decode(previous.scriptPubKey), check.network)
      : null

    // A listing the wallet signed for a coin holds in any transaction that keeps its input and its
    // output, so a whole signature beside that coin, counted as someone else's, could have the
    // wallet pay its own listing's price while the coin goes elsewhere.
    if (whole && !coin && address && check.ownAddress(address)) {
      throw new Error(`Input ${index} spends a coin of this wallet that Saffron isn't signing`)
    }

    return {
      index,
      outpoint,
      value: previous?.value ?? null,
      address,
      own: coin !== null,
      signs: signed.has(index),
      inscriptions: previous?.inscriptions ?? null,
    }
  })
  const scripts = range(transaction.outputsLength).map(
    (index) => transaction.getOutput(index).script ?? new Uint8Array(),
  )
  const outputs = scripts.map((script, index): ReviewedOutput => {
    const address = addressOfScript(script, check.network)

    return {
      index,
      address,
      script: address === null ? bareScriptOf(script) : null,
      value: transaction.getOutput(index).amount ?? 0n,
      own: address ? (check.ownAddress(address)?.role ?? null) : null,
      inscriptions: [],
      inscriptionCount: 0,
    }
  })

  if (!whole) {
    const listings = site.signing.map(({ index, coin }) => listingOf(index, coin, outputs))

    return {
      txid: site.txid,
      commitment: site.commitment,
      inputs,
      outputs,
      listings,
      fee: null,
      feeRate: null,
      leaving: null,
      leavingInscriptions: [],
      possibleParents: [],
      unprotectedInscriptions: [],
      ownNotices: listings.flatMap(listingNotices),
      otherNotices: [],
    }
  }

  const values = inputs.map(({ value }) => value ?? 0n)
  const fee = sum(values) - sum(outputs.map(({ value }) => value))

  if (fee <= 0n) throw new Error('The outputs spend everything the inputs hold, or more')

  const feeRate = feeRateOf(fee, inputs, signed, scripts, check.network)

  if (feeRate > maximumFeeRate) {
    throw new Error(
      `The fee rate, about ${Math.round(feeRate)} sat/vB, is past what Saffron allows`,
    )
  }

  const { leavingInscriptions, possibleParents, unprotectedInscriptions, otherNotices } =
    landInscriptions(inputs, outputs, signed)
  const leaving =
    sum(site.signing.map(({ coin }) => coin.value)) -
    sum(outputs.filter(({ own }) => own !== null).map(({ value }) => value))

  return {
    txid: site.txid,
    commitment: site.commitment,
    inputs,
    outputs,
    listings: [],
    fee,
    feeRate,
    leaving,
    leavingInscriptions,
    possibleParents,
    unprotectedInscriptions,
    ownNotices: [
      ...otherWalletNotices(inputs, check.otherWalletName),
      ...leavingInscriptions.map(leavingMessage),
      ...unprotectedInscriptions.map(unprotectedMessage),
      ...possibleParents.map(possibleParentMessage),
    ],
    otherNotices,
  }
}

// A listing another of the user's wallets signed holds the same way, but refusing would tell the
// site which coins are the user's, so the window warns instead: once for each wallet, since a site
// chooses how many inputs there are.
function otherWalletNotices(
  inputs: ReviewedInput[],
  otherWalletName: SitePsbtCheck['otherWalletName'],
): string[] {
  const held = inputs.flatMap(({ index, address, signs }) => {
    const name = address && !signs ? otherWalletName(address) : null

    return name === null ? [] : [{ index, name }]
  })
  const names = [...new Set(held.map(({ name }) => name))]

  return names.map((name) => {
    const indexes = held.filter((input) => input.name === name).map(({ index }) => index)
    const [only] = indexes

    if (only !== undefined && indexes.length === 1) {
      return `Input ${only} is a coin of ${name}, not signed here; this would complete any listing ${name} signed for it`
    }

    return `${indexes.length.toLocaleString('en-US')} inputs are coins of ${name}, not signed here; this would complete any listing ${name} signed for them`
  })
}

function assertSpendable(index: number, coin: WalletUtxo, context: SpendContext): void {
  if (carriesInscriptions(coin)) {
    const problem = inscriptionCoinProblem(coin, context)

    if (problem) throw new Error(`Input ${index}: ${inscriptionSendMessages[problem]}`)

    return
  }

  const problem = spendProblem(coin, context, minimumFeeRate)

  if (problem && problem !== 'below-fee') {
    throw new Error(`Input ${index} is a coin Send wouldn't spend (${problem})`)
  }
}

function assertClaimedOutput(
  index: number,
  claimed: { script: Uint8Array; amount: bigint } | undefined,
  read: { value: bigint; scriptPubKey: string },
): void {
  if (!claimed) return
  if (claimed.amount === read.value && hex.encode(claimed.script) === read.scriptPubKey) return

  throw new Error(`Input ${index} claims a coin other than the one its transaction pays`)
}

// btc-signer reads every input's coin for a Taproot signature, whatever its sighash.
function assertCarriesCoin(index: number, input: ReturnType<Transaction['getInput']>): void {
  try {
    getPrevOut(input)
  } catch {
    throw new Error(
      `Input ${index} doesn't carry the coin it spends (witnessUtxo), which a Taproot signature needs`,
    )
  }
}

function listingOf(index: number, coin: WalletUtxo, outputs: ReviewedOutput[]): PsbtListing {
  const output = outputs[index]

  if (!output)
    throw new Error(`Input ${index} is listed, but the PSBT has no output ${index} to pay for it`)
  if (!output.address) {
    throw new Error(
      `Input ${index} is listed for output ${index}, which has no address, so nobody could pay for it`,
    )
  }

  return {
    input: index,
    outpoint: outpointOf(coin),
    value: coin.value,
    inscriptions: coin.inscriptions,
    inscriptionCount: coin.inscriptionCount,
    payment: { output: index, address: output.address, value: output.value, own: output.own },
  }
}

// A listing paying someone else gives the coin away, and one paying less than the coin holds
// leaves the rest to whoever completes it.
function listingNotices({ input, value, payment }: PsbtListing): string[] {
  return [
    ...(payment.own === null ? [`The payment for input ${input} goes to someone else`] : []),
    ...(payment.value < value
      ? [
          `The payment for input ${input} is less than its coin holds; whoever buys it gets the rest`,
        ]
      : []),
  ]
}

// Saffron's coins carrying inscriptions must each land whole in one output with an address, never
// in the fee; another's is only shown, with a notice when it doesn't. One of Saffron's that lands
// outside the wallet is named apart from its output: a site orders the inputs, and an output
// lists only the first inscriptions to land on it, so others' ahead of it could fill that list.
//
// One that stays in the wallet is named too when Saffron doesn't sign every input. ord makes a new
// inscription the child of one it names as its parent, if its transaction spends that one, and
// reads the new one from an input's witness, which no signature covers and this review doesn't
// read. So such an input can give the wallet's inscription children, as only its owner should,
// while the inscription itself goes nowhere.
//
// One that stays in the wallet at a payment address is named as well, whoever signs. Nothing
// protects a coin there by what it carries, so a later payment can spend it, and Send has the user
// check that address before it moves an inscription there.
function landInscriptions(
  inputs: ReviewedInput[],
  outputs: ReviewedOutput[],
  signed: ReadonlyMap<number, SigningInput>,
): {
  leavingInscriptions: SpentInscriptions[]
  possibleParents: SpentInscriptions[]
  unprotectedInscriptions: SpentInscriptions[]
  otherNotices: string[]
} {
  const flow: SatFlowInput[] = inputs.map((input) => ({
    outpoint: input.outpoint,
    value: input.value ?? 0n,
    inscriptions: input.inscriptions ?? [],
    protected: signed.has(input.index),
  }))
  const risks = findAssetRisks(flow, outputs)
  const blocking = risks.filter(({ severity }) => severity === 'block')

  if (blocking.length > 0) throw new AssetAtRiskError(blocking)

  const ranges = traceSatFlow(flow, outputs)
  const othersSign = inputs.some(({ index }) => !signed.has(index))
  const leaving: SpentInscriptions[] = []
  const possibleParents: SpentInscriptions[] = []
  const unprotected: SpentInscriptions[] = []

  for (const input of inputs) {
    const destinations = new Set(
      ranges.filter((range) => range.inputIndex === input.index).map((range) => range.outputIndex),
    )
    const [destination] = destinations

    if (destinations.size !== 1 || destination === null || destination === undefined) continue

    const output = outputs[destination]
    const listed = input.inscriptions ?? []
    const count = signed.get(input.index)?.coin.inscriptionCount ?? 0

    // An output makes a coin, which keeps only its first inscriptions however many coins land on
    // it, and one of the wallet's coins lists only its first, so an output lists the first and
    // counts them all.
    if (output) {
      const room = maximumInscriptionsPerCoin - output.inscriptions.length

      output.inscriptions.push(...listed.slice(0, room))
      output.inscriptionCount += Math.max(count, listed.length)
    }

    if (!output || count === 0) continue

    const spent = { input: input.index, inscriptions: listed, inscriptionCount: count }

    if (output.own === null) {
      leaving.push(spent)
      continue
    }

    // A single-address wallet's one address reads as the ordinals address.
    if (output.own !== 'ordinals') unprotected.push(spent)
    if (othersSign) possibleParents.push(spent)
  }

  return {
    leavingInscriptions: leaving,
    possibleParents,
    unprotectedInscriptions: unprotected,
    otherNotices: [
      ...riskNotices(risks),
      ...unindexedNotices(
        inputs.filter(({ inscriptions }) => inscriptions === null).map(({ index }) => index),
      ),
    ],
  }
}

// A site can spend any number of others' coins, so those at the same risk share one notice.
function riskNotices(risks: AssetRisk[]): string[] {
  const outcomes = [...new Set(risks.map(({ outcome }) => outcome))]

  return outcomes.map((outcome) => {
    const sharing = risks.filter((risk) => risk.outcome === outcome)
    const [only] = sharing

    if (only && sharing.length === 1) return assetRiskMessage(only)

    return `The inscriptions of ${sharing.length.toLocaleString('en-US')} inputs would ${assetRiskWords[outcome]}`
  })
}

// So do the coins ord hasn't indexed.
function unindexedNotices(indexes: number[]): string[] {
  const [first] = indexes

  if (first === undefined) return []
  if (indexes.length === 1) {
    return [`ord hasn't indexed input ${first}'s coin yet, so its inscriptions aren't shown`]
  }

  return [
    `ord hasn't indexed the coins of ${indexes.length.toLocaleString('en-US')} inputs yet, so their inscriptions aren't shown`,
  ]
}

// The window lists another's inscriptions quietly, but the wallet's own leaving it is a warning.
function leavingMessage({ input, inscriptionCount }: SpentInscriptions): string {
  if (inscriptionCount === 1) return `Your inscription on input ${input} goes to someone else`

  return `Your ${inscriptionCount.toLocaleString('en-US')} inscriptions on input ${input} go to someone else`
}

// A change address is a payment address too.
function unprotectedMessage({ input, inscriptionCount }: SpentInscriptions): string {
  const address = 'one of your payment addresses'

  if (inscriptionCount === 1) {
    return `Your inscription on input ${input} goes to ${address}, where it can go out with a payment`
  }

  return `Your ${inscriptionCount.toLocaleString('en-US')} inscriptions on input ${input} go to ${address}, where they can go out with a payment`
}

// The window says how many inputs the user signs, so the rest are the ones they don't.
function possibleParentMessage({ input, inscriptionCount }: SpentInscriptions): string {
  const children = "can get child inscriptions from the inputs you don't sign"

  if (inscriptionCount === 1) return `Your inscription on input ${input} ${children}`

  return `Your ${inscriptionCount.toLocaleString('en-US')} inscriptions on input ${input} ${children}`
}

// Other inputs are sized as single-key spends of their script type, and any other type as a bare
// input, so the rate errs high.
function feeRateOf(
  fee: bigint,
  inputs: ReviewedInput[],
  signed: ReadonlyMap<number, SigningInput>,
  outputScripts: Uint8Array[],
  network: BitcoinNetwork,
): number {
  const spends = inputs.map((input) => {
    const own = signed.get(input.index)?.coin.spend

    if (own) return own
    if (!input.address) return null

    const scriptType = keyScriptTypes[parseAddress(input.address, network).outputType]

    return scriptType ? { kind: 'key' as const, scriptType, publicKey: '', path: null } : null
  })

  return Number(fee) / leastVirtualSize({ inputs: spends, outputScripts })
}

// Whether signing it, finalized, leaves a whole transaction to broadcast: one signature for the
// whole transaction, and every input Saffron doesn't sign final already.
export function completesTransaction(site: SitePsbt): boolean {
  if (site.commitment !== 'whole') return false

  const transaction = readPsbt(site.psbt)
  const signing = new Set(site.signing.map(({ index }) => index))

  return Array.from({ length: transaction.inputsLength }, (_, index) => index).every((index) => {
    const input = transaction.getInput(index)

    return (
      signing.has(index) ||
      input.finalScriptSig !== undefined ||
      input.finalScriptWitness !== undefined
    )
  })
}

// Signs what the review covered, writing Saffron's own fields on its inputs first, and adds the
// coins of other inputs a Taproot signature needs. Finalizing puts each signature in its input's
// final witness or script, as the option autoFinalized asks.
export function signSitePsbt(
  site: SitePsbt,
  previousOutputs: ReadonlyMap<string, PreviousOutput>,
  privateKeys: ReadonlyMap<string, Uint8Array>,
  finalize: boolean,
  network: BitcoinNetwork,
): SignedSitePsbt {
  const transaction = preparedSitePsbt(site, previousOutputs, network)

  for (const { index, coin, sighashType } of site.signing) {
    const privateKey = privateKeys.get((coin.spend as { publicKey: string }).publicKey)

    if (!privateKey) throw new Error(`No private key for input ${index}`)

    transaction.signIdx(privateKey, index, [sighashType])
  }

  return finishedSitePsbt(transaction, site, finalize)
}

// The PSBT as Saffron signs it: the coins of other inputs it read added, and its own inputs'
// fields written, every one before any signs, since a Taproot signature reads every input's coin.
export function preparedSitePsbt(
  site: SitePsbt,
  previousOutputs: ReadonlyMap<string, PreviousOutput>,
  network: BitcoinNetwork,
): Transaction {
  const transaction = readPsbt(site.psbt)

  for (const { index, outpoint } of site.otherInputs) {
    const previous = previousOutputs.get(outpoint)

    if (!previous || transaction.getInput(index).witnessUtxo) continue

    transaction.updateInput(
      index,
      { witnessUtxo: { script: hex.decode(previous.scriptPubKey), amount: previous.value } },
      true,
    )
  }

  for (const { index, coin, sighashType } of site.signing) {
    writeOwnFields(transaction, index, coin, sighashType, network)
  }

  return transaction
}

// Once Saffron's inputs carry their signatures.
export function finishedSitePsbt(
  transaction: Transaction,
  site: SitePsbt,
  finalize: boolean,
): SignedSitePsbt {
  if (finalize) {
    for (const { index, coin } of site.signing) finalizeKeyInput(transaction, index, coin)
  }

  const psbt = transaction.toPSBT()

  if (site.commitment !== 'whole' || !transaction.isFinal) return { psbt, completed: null }

  // Finalizing writes script signatures, which the txid covers.
  return {
    psbt,
    completed: { transactionHex: hex.encode(transaction.extract()), txid: transaction.id },
  }
}

// The page's fields that make the transaction itself: the outpoint, the sequence and PSBTv2's lock
// times. Saffron writes every other field of its own inputs.
const transactionFields = new Set([
  'txid',
  'index',
  'sequence',
  'requiredHeightLocktime',
  'requiredTimeLocktime',
])

function writeOwnFields(
  transaction: Transaction,
  index: number,
  coin: WalletUtxo,
  sighashType: number,
  network: BitcoinNetwork,
): void {
  const cleared = Object.keys(transaction.getInput(index))
    .filter((name) => !transactionFields.has(name))
    .map((name) => [name, undefined])
  const own = Object.entries(inputUpdate(coin, network)).filter(
    ([name]) => !transactionFields.has(name),
  )

  update(transaction, index, {
    ...Object.fromEntries(cleared),
    ...Object.fromEntries(own),
    sighashType,
  })
}

type InputFields = Parameters<Transaction['updateInput']>[1]

// btc-signer deletes a field given as undefined.
function update(transaction: Transaction, index: number, fields: Record<string, unknown>): void {
  transaction.updateInput(index, fields as InputFields, true)
}

function finalizeKeyInput(transaction: Transaction, index: number, coin: WalletUtxo): void {
  const input = transaction.getInput(index)
  const spend = coin.spend as { scriptType: ScriptType; publicKey: string }
  const publicKey = hex.decode(spend.publicKey)
  const signature = input.partialSig?.[0]?.[1]
  const cleared = {
    tapKeySig: undefined,
    tapInternalKey: undefined,
    partialSig: undefined,
    redeemScript: undefined,
    sighashType: undefined,
  }

  if (spend.scriptType === 'p2tr') {
    if (!input.tapKeySig) throw new Error(`Input ${index} has no signature`)

    update(transaction, index, { ...cleared, finalScriptWitness: [input.tapKeySig] })
    return
  }

  if (!signature) throw new Error(`Input ${index} has no signature`)

  if (spend.scriptType === 'p2wpkh') {
    update(transaction, index, { ...cleared, finalScriptWitness: [signature, publicKey] })
    return
  }

  if (spend.scriptType === 'p2sh-p2wpkh') {
    if (!input.redeemScript) throw new Error(`Input ${index} has no redeem script`)

    update(transaction, index, {
      ...cleared,
      finalScriptSig: Script.encode([input.redeemScript]),
      finalScriptWitness: [signature, publicKey],
    })
    return
  }

  update(transaction, index, { ...cleared, finalScriptSig: Script.encode([signature, publicKey]) })
}

function isTaproot(coin: WalletUtxo): boolean {
  return coin.spend.kind === 'key' && coin.spend.scriptType === 'p2tr'
}

function sum(values: bigint[]): bigint {
  return values.reduce((total, value) => total + value, 0n)
}

function range(length: number): number[] {
  return Array.from({ length }, (_, index) => index)
}
