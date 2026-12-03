import { formatBitcoin, maximumFeeRate, minimumFeeRate } from '../format'
import {
  dustLimit,
  firstProtectedAddress,
  listedCoins,
  spendableCoins,
  total,
  walletAddressLane,
} from '../sample/holdings'
import { address, transaction } from '../sample/made-up'
import {
  type ActivityEntry,
  type Coin,
  type HeldInscription,
  rates,
  type Wallet,
} from '../sample/wallets'
import type { Draft, Plan, PlanOutput, State } from './state'
import { walletOf } from './state'

const amountPattern = /^(\d{1,8})(?:\.(\d{0,8}))?$/
const addressPattern = /^(bc1[02-9ac-hj-np-z]{11,71}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/
const customRatePattern = /^\d+(\.\d+)?$/
const shortError = { error: 'Not enough bitcoin for this amount and its fee.' }

type Planned = Plan | { error: string }

export type RecipientNote = { tone: 'info' | 'warning'; text: string }

export function feeOf(inputs: number, outputs: number, rate: number): number {
  return Math.ceil((10.5 + 68 * inputs + 31 * outputs) * rate)
}

export function amountProblem({ amount, max }: Draft): string | null {
  if (max || amount.trim() === '') return null
  if (amount.includes(',')) return 'Use a dot for decimals, without commas'

  return amountPattern.test(amount.trim()) ? null : 'Enter an amount in BTC'
}

export function amountOf({ amount }: Draft): number {
  const [, whole, fraction = ''] = amountPattern.exec(amount.trim()) ?? []

  return whole === undefined ? 0 : Number(whole) * 1e8 + Number(fraction.padEnd(8, '0'))
}

// The fee rate in sat/vB, or null while the custom one isn't a rate the wallet takes.
export function rateOf({ rate, custom }: Pick<Draft, 'rate' | 'custom'>): number | null {
  const listed = rates.find(({ id }) => id === rate)

  if (listed) return listed.perByte

  const trimmed = custom.trim()

  if (!customRatePattern.test(trimmed)) return null

  const numeric = Number(trimmed)

  return numeric >= minimumFeeRate && numeric <= maximumFeeRate ? numeric : null
}

export function pickedEntries(wallet: Wallet, picks: string[] | null) {
  if (!picks) return null

  const pickedSet = new Set(picks)

  return listedCoins(wallet, true).filter((entry) => pickedSet.has(entry.key))
}

export function currentPicks(wallet: Wallet, picks: string[] | null): string[] | null {
  if (!picks) return null

  const entries = pickedEntries(wallet, picks)

  return entries && entries.length > 0 ? entries.map((entry) => entry.key) : null
}

export function pickedTotalOf(wallet: Wallet, picks: string[] | null): number | null {
  const entries = pickedEntries(wallet, picks)

  return entries ? total(entries) : null
}

// Everything the wallet (or picked coins) can send at the draft's rate, as the amount field writes it.
export function everything(wallet: Wallet, draft: Draft): string {
  const rate = rateOf(draft) ?? 1
  const entries = pickedEntries(wallet, draft.picks)
  const items = entries ?? spendableCoins(wallet)

  if (items.length === 0) return ''

  const amount = total(items) - feeOf(items.length, 1, rate)

  return amount >= dustLimit ? formatBitcoin(amount) : ''
}

export function sendsInscription(state: State): boolean {
  return state.screen === 'send-inscription'
}

export function ready(state: State): boolean {
  const { draft, screen } = state
  const wallet = walletOf(state)
  const rate = rateOf(draft)

  if (screen === 'consolidate') {
    return rate !== null && spendableCoins(wallet).length >= 2
  }

  if (screen === 'bump') {
    const entry = wallet.activity.find((item) => item.id === state.bump?.txid)

    return rate !== null && entry?.bump !== undefined
  }

  if (wallet.miniscript) {
    const customSelected = draft.rate === 'custom' || draft.editing
    const validTo = draft.to.trim() === '' || addressPattern.test(draft.to.trim())
    const validAmount = draft.max || draft.amount.trim() === '' || amountProblem(draft) === null

    return !customSelected && validTo && (sendsInscription(state) || validAmount)
  }

  if (!addressPattern.test(draft.to.trim())) return false

  return (
    sendsInscription(state) || draft.max || (amountProblem(draft) === null && amountOf(draft) > 0)
  )
}

export function planBitcoin(
  wallet: Wallet,
  to: string,
  amount: number,
  rate: number,
  picks: string[] | null,
  max: boolean,
  txSeed: number,
): Planned {
  const id = transaction(txSeed)
  const changeAddress = address(wallet.prefix, 60 + txSeed)

  if (picks !== null) {
    const entries = pickedEntries(wallet, picks) ?? []

    if (entries.length === 0) return { error: 'Choose at least one coin to spend.' }

    const chosenCoins = entries.flatMap((entry) => (entry.coin ? [entry.coin] : []))
    const chosenInscriptions = entries.flatMap((entry) =>
      entry.inscription ? [entry.inscription] : [],
    )
    const spent = total(entries)
    const inputCount = entries.length
    const sendAmount = max ? spent - feeOf(inputCount, 1, rate) : amount

    if (sendAmount < dustLimit) {
      return {
        error: max
          ? 'Picked coins do not cover the network fee.'
          : `The smallest amount is ${dustLimit} SATS.`,
      }
    }
    if (spent < sendAmount + feeOf(inputCount, 1, rate)) {
      return { error: 'Picked coins do not cover this amount and its fee.' }
    }

    const changeWithTwo = max ? 0 : spent - sendAmount - feeOf(inputCount, 2, rate)
    const change = changeWithTwo >= dustLimit ? changeWithTwo : 0
    const fee = change > 0 ? feeOf(inputCount, 2, rate) : spent - sendAmount
    const pendingInputs = chosenCoins.filter((coin) => coin.pending).length

    return {
      to,
      id,
      amount: sendAmount,
      rate,
      fee,
      change,
      changeAddress,
      inputs: inputCount,
      chosenCoins,
      chosenInscriptions,
      gift: null,
      picked: true,
      pendingInputs,
      carriedInscriptions: chosenInscriptions,
      leaving: sendAmount + fee,
      bump: null,
    }
  }

  const available = spendableCoins(wallet)

  if (max) {
    if (available.length === 0) return shortError

    const spent = total(available)
    const fee = feeOf(available.length, 1, rate)
    const sendAmount = spent - fee

    if (sendAmount < dustLimit) return shortError

    return {
      to,
      id,
      amount: sendAmount,
      rate,
      fee,
      change: 0,
      changeAddress,
      inputs: available.length,
      chosenCoins: available,
      chosenInscriptions: [],
      gift: null,
      picked: false,
      pendingInputs: 0,
      carriedInscriptions: [],
      leaving: sendAmount + fee,
      bump: null,
    }
  }

  if (amount < dustLimit) return { error: `The smallest amount is ${dustLimit} SATS.` }

  const chosenCoins: Coin[] = []
  let spent = 0

  for (const coin of available) {
    chosenCoins.push(coin)
    spent += coin.sats

    if (spent >= amount + feeOf(chosenCoins.length, 2, rate)) break
  }

  if (spent < amount + feeOf(chosenCoins.length, 1, rate)) return shortError

  const changeWithTwo = spent - amount - feeOf(chosenCoins.length, 2, rate)
  const change = changeWithTwo >= dustLimit ? changeWithTwo : 0
  const fee = change > 0 ? feeOf(chosenCoins.length, 2, rate) : spent - amount

  return {
    to,
    id,
    amount,
    rate,
    fee,
    change,
    changeAddress,
    inputs: chosenCoins.length,
    chosenCoins,
    chosenInscriptions: [],
    gift: null,
    picked: false,
    pendingInputs: 0,
    carriedInscriptions: [],
    leaving: amount + fee,
    bump: null,
  }
}

// An inscription moves whole on its own coin, and a payment coin beside it pays the fee.
export function planInscription(
  wallet: Wallet,
  to: string,
  gift: HeldInscription,
  rate: number,
  txSeed: number,
): Planned {
  const fee = feeOf(2, 2, rate)
  const payer = spendableCoins(wallet).find(({ sats }) => sats >= fee + dustLimit)

  if (!payer) return shortError

  const id = transaction(txSeed)
  const changeAddress = address(wallet.prefix, 60 + txSeed)

  return {
    to,
    id,
    amount: gift.sats,
    rate,
    fee,
    change: payer.sats - fee,
    changeAddress,
    inputs: 2,
    chosenCoins: [payer],
    chosenInscriptions: [gift],
    gift,
    picked: false,
    pendingInputs: 0,
    carriedInscriptions: [gift],
    leaving: gift.sats + fee,
    bump: null,
  }
}

export function planConsolidation(wallet: Wallet, rate: number, txSeed: number): Planned {
  const chosenCoins = spendableCoins(wallet)

  if (chosenCoins.length < 2) return { error: 'Need at least two plain coins to combine.' }

  const spent = total(chosenCoins)
  const fee = feeOf(chosenCoins.length, 1, rate)
  const combined = spent - fee

  if (combined < dustLimit) return shortError

  const destination = address(wallet.prefix, wallet.seed + wallet.fresh)
  const id = transaction(txSeed)
  const outputs: PlanOutput[] = [
    { kind: 'recipient', own: true, address: destination, sats: combined },
  ]

  return {
    to: destination,
    id,
    amount: combined,
    rate,
    fee,
    change: combined,
    changeAddress: destination,
    inputs: chosenCoins.length,
    chosenCoins,
    chosenInscriptions: [],
    gift: null,
    picked: false,
    pendingInputs: 0,
    carriedInscriptions: [],
    leaving: fee,
    bump: { kind: 'consolidate', outputs },
  }
}

export function planBump(
  wallet: Wallet,
  entry: ActivityEntry,
  kind: 'speed-up' | 'cancel',
  rate: number,
  txSeed: number,
): Planned {
  const bump = entry.bump

  if (!bump) return { error: 'This transaction can no longer be bumped.' }
  if (rate <= bump.feeRate) {
    return { error: `Choose a fee rate higher than ${bump.feeRate} sat/vB.` }
  }

  const id = transaction(txSeed)
  const inputCount = bump.spentCoins.length + bump.spentInscriptions.length
  const totalIn = total(bump.spentCoins) + total(bump.spentInscriptions)

  if (kind === 'cancel') {
    const hasInscription = bump.spentInscriptions.length > 0
    const returnOutputs = hasInscription ? 2 : 1
    const fee = feeOf(inputCount, returnOutputs, rate)
    const inscriptionSats = total(bump.spentInscriptions)
    const returnedBitcoin = totalIn - inscriptionSats - fee

    if (returnedBitcoin < dustLimit) return shortError

    const returnAddress = address(wallet.prefix, wallet.seed + wallet.fresh)
    const protectedAddress = firstProtectedAddress(wallet)
    const outputs: PlanOutput[] = [
      ...(hasInscription
        ? [
            {
              kind: 'inscription' as const,
              own: true,
              address: protectedAddress,
              sats: inscriptionSats,
            },
          ]
        : []),
      { kind: 'recipient', own: true, address: returnAddress, sats: returnedBitcoin },
    ]

    return {
      to: returnAddress,
      id,
      amount: returnedBitcoin,
      rate,
      fee,
      change: returnedBitcoin,
      changeAddress: returnAddress,
      inputs: inputCount,
      chosenCoins: bump.spentCoins,
      chosenInscriptions: bump.spentInscriptions,
      gift: bump.gift,
      picked: false,
      pendingInputs: 0,
      carriedInscriptions: bump.spentInscriptions,
      leaving: fee,
      bump: {
        kind: 'cancel',
        stuckTxid: entry.id,
        stuckFeeRate: bump.feeRate,
        outputs,
      },
    }
  }

  // Speed up: pay the same recipient and amount at the higher fee rate, pulling plain coins if needed.
  const chosenCoins = [...bump.spentCoins]
  let runningIn = totalIn
  let runningInputs = inputCount

  if (runningIn < bump.amount + feeOf(runningInputs, 1, rate)) {
    for (const extra of spendableCoins(wallet)) {
      if (chosenCoins.includes(extra)) continue

      chosenCoins.push(extra)
      runningIn += extra.sats
      runningInputs += 1

      if (runningIn >= bump.amount + feeOf(runningInputs, 2, rate)) break
    }
  }

  const feeTwo = feeOf(runningInputs, 2, rate)
  const feeOne = feeOf(runningInputs, 1, rate)

  if (runningIn < bump.amount + feeOne) return shortError

  const changeWithTwo = runningIn - bump.amount - feeTwo
  const change = changeWithTwo >= dustLimit ? changeWithTwo : 0
  const fee = change > 0 ? feeTwo : runningIn - bump.amount
  const outputs: PlanOutput[] = [
    {
      kind: bump.gift ? 'inscription' : 'recipient',
      own: false,
      address: bump.recipient,
      sats: bump.amount,
    },
    ...(change > 0
      ? [{ kind: 'change' as const, own: true, address: bump.changeAddress, sats: change }]
      : []),
  ]

  return {
    to: bump.recipient,
    id,
    amount: bump.amount,
    rate,
    fee,
    change,
    changeAddress: bump.changeAddress,
    inputs: runningInputs,
    chosenCoins,
    chosenInscriptions: bump.spentInscriptions,
    gift: bump.gift,
    picked: false,
    pendingInputs: 0,
    carriedInscriptions: bump.spentInscriptions,
    leaving: bump.amount + fee,
    bump: {
      kind: 'speed-up',
      stuckTxid: entry.id,
      stuckFeeRate: bump.feeRate,
      outputs,
    },
  }
}

export function recipientNoteFor(state: State, wallet: Wallet, plan: Plan): RecipientNote {
  const ownLane = walletAddressLane(wallet, plan.to)

  if (ownLane === 'protected') {
    return plan.gift
      ? { tone: 'info', text: 'This is your own protected address.' }
      : {
          tone: 'warning',
          text: 'Your protected address, where Saffron never spends bitcoin by default.',
        }
  }

  if (ownLane === 'bitcoin') {
    return plan.gift
      ? {
          tone: 'warning',
          text: 'Your payment address. An inscription here can go out with a payment.',
        }
      : { tone: 'info', text: 'This is one of your own payment addresses.' }
  }

  if (state.sentRecipients.includes(plan.to)) {
    return { tone: 'info', text: "You've sent to this address before." }
  }

  return { tone: 'info', text: "This wallet hasn't sent to this address recently." }
}

export function availableTo(state: State): number {
  const wallet = walletOf(state)
  const picked = pickedTotalOf(wallet, state.draft.picks)

  return picked ?? total(spendableCoins(wallet))
}
