import { dustLimitFor } from '../transactions/amounts'
import { inputFee } from '../transactions/size'
import { absoluteLockOf, type RelativeLock, relativeLockOf } from './timelocks'
import { outpointOf, outputTypeOf, requiredScriptPath, type WalletUtxo } from './types'

export type WalletLayout = 'lanes' | 'single-address'

export type ProtectionReason = 'ordinals-address' | 'user-locked' | 'inscription'

export type ProtectionContext = {
  lockedOutpoints: ReadonlySet<string>
}

export type ChainTip = { tipHeight: number; tipMedianTime: number }

export type SpendContext = ProtectionContext &
  ChainTip & {
    // Coins the user picked by hand. Automatic selection leaves out dust and coins worth less
    // than their fee, while spending a picked coin is policy-valid as long as every output meets
    // its own dust limit.
    pickedOutpoints?: ReadonlySet<string>
    // Protected coins the user picked by hand and confirmed spending. Automatic selection has none.
    confirmedOutpoints?: ReadonlySet<string>
    // Pending coins confirmed the same way, kept apart: one that turns out protected once ord
    // indexes it needs that confirmation too.
    confirmedPendingOutpoints?: ReadonlySet<string>
  }

export function chainTipOf(block: { height: number; medianTime: number }): ChainTip {
  return { tipHeight: block.height, tipMedianTime: block.medianTime }
}

// A single-address wallet's coins carry the 'single' role, so the role says which rule applies.
// A miniscript wallet's cosigners may use wallets that don't know its lanes, so its coins
// carrying inscriptions are protected at any address too.
export function protectionReasons(
  utxo: WalletUtxo,
  context: ProtectionContext,
): ProtectionReason[] {
  const reasons = ruleReasons(utxo)

  if (context.lockedOutpoints.size > 0 && context.lockedOutpoints.has(outpointOf(utxo))) {
    reasons.push('user-locked')
  }

  return reasons
}

export function isProtected(utxo: WalletUtxo, context: ProtectionContext): boolean {
  if (isRuleProtected(utxo)) return true

  return context.lockedOutpoints.size > 0 && context.lockedOutpoints.has(outpointOf(utxo))
}

// Bitcoin Core's dust rule for the coin's own output type, so change Saffron makes at the limit
// stays spendable.
export function isDust(utxo: Pick<WalletUtxo, 'value' | 'spend'>): boolean {
  return utxo.value < dustLimitFor(outputTypeOf(utxo.spend))
}

// Counts every inscription ord reports, not only the ones a coin keeps.
export function carriesInscriptions(utxo: WalletUtxo): boolean {
  return utxo.inscriptionCount > 0
}

export function isPending(utxo: WalletUtxo): boolean {
  return utxo.confirmations === 0 || !utxo.indexed
}

// A coin whose SATS a fee bump keeps where they are: one a rule protects, one carrying
// inscriptions, or one unconfirmed or not indexed, whose assets nobody knows yet.
export function mayCarryAssets(utxo: WalletUtxo, context: ProtectionContext): boolean {
  return isProtected(utxo, context) || carriesInscriptions(utxo) || isPending(utxo)
}

// Confirmed plain bitcoin, the only coins that pay a fee bump or join a consolidation.
export function isPlainCoin(utxo: WalletUtxo, context: ProtectionContext): boolean {
  return !mayCarryAssets(utxo, context)
}

// Plain bitcoin that reached the ordinals address: ord reports nothing on it, and it isn't pending.
// The ordinals address keeps it out of sends all the same.
export function isStrayBitcoin(utxo: WalletUtxo): boolean {
  return utxo.role === 'ordinals' && !carriesInscriptions(utxo) && !isPending(utxo)
}

export type SpendProblem = 'protected' | 'dust' | 'timelocked' | 'below-fee' | 'pending'

export function isSpendable(utxo: WalletUtxo, context: SpendContext, feeRate: number): boolean {
  return spendProblem(utxo, context, feeRate) === null
}

// Why a coin can't be spent, or null when it can.
export function spendProblem(
  utxo: WalletUtxo,
  context: SpendContext,
  feeRate: number,
): SpendProblem | null {
  let cachedOutpoint: string | undefined
  const outpoint = () => {
    cachedOutpoint ??= outpointOf(utxo)

    return cachedOutpoint
  }
  const hasOutpoint = (set: ReadonlySet<string> | undefined) =>
    set !== undefined && set.size > 0 && set.has(outpoint())
  const picked = hasOutpoint(context.pickedOutpoints)
  const protectedCoin = isRuleProtected(utxo) || hasOutpoint(context.lockedOutpoints)

  if (protectedCoin && !hasOutpoint(context.confirmedOutpoints)) return 'protected'
  if (isDust(utxo) && !picked) return 'dust'
  if (!isUnlocked(utxo, context)) return 'timelocked'
  if (isPending(utxo) && !hasOutpoint(context.confirmedPendingOutpoints)) return 'pending'

  // Last, since a replacement takes such a coin anyway (planFromTransaction).
  if (!picked && utxo.value <= inputFee(utxo.spend, feeRate)) return 'below-fee'

  return null
}

export type InscriptionSendProblem = 'user-locked' | 'timelocked' | 'pending'

export const inscriptionSendMessages: Record<InscriptionSendProblem, string> = {
  'user-locked': "The inscription's coin is locked. Unlock it in Coins to send it.",
  timelocked: "The inscription's coin can't be spent along this path yet.",
  pending: "The inscription's coin isn't confirmed and indexed by ord yet.",
}

// Why an inscription send can't spend the inscription's own coin, or null when it can. That coin
// is protected by design, but a lock the user set still keeps it unless they confirmed the coin,
// as asking to send its inscription does.
export function inscriptionSendProblem(
  coin: WalletUtxo,
  context: SpendContext,
): InscriptionSendProblem | null {
  return inscriptionCoinProblem(coin, context) ?? (isUnlocked(coin, context) ? null : 'timelocked')
}

// The part of that rule no spend path changes, for listing the coins a send may pick.
export function inscriptionCoinProblem(
  coin: WalletUtxo,
  context: Pick<SpendContext, 'lockedOutpoints' | 'confirmedOutpoints'>,
): Exclude<InscriptionSendProblem, 'timelocked'> | null {
  const outpoint = outpointOf(coin)

  if (context.lockedOutpoints.has(outpoint) && !context.confirmedOutpoints?.has(outpoint)) {
    return 'user-locked'
  }
  if (isPending(coin)) return 'pending'

  return null
}

// Whether a transaction along the coin's path can enter the next block: the tip is that block's
// parent, and its median time past is what time-based locks are held to.
export function isUnlocked(utxo: WalletUtxo, tip: ChainTip): boolean {
  if (utxo.spend.kind === 'key') return true

  const { older, after } = requiredScriptPath(utxo.spend)

  return (
    (older === null || relativeUnlocked(utxo, older, tip)) &&
    (after === null || absoluteLockReached(after, tip))
  )
}

function relativeUnlocked(utxo: WalletUtxo, older: number, tip: ChainTip): boolean {
  const wait = relativeLockRemaining(utxo, older, tip)

  if (wait === null) return false

  return wait.kind === 'blocks' ? wait.blocks === 0 : wait.seconds === 0
}

// What is left of a relative lock on a coin, in blocks or seconds, 0 once it's open. Null until
// the coin confirms and its lock starts.
export function relativeLockRemaining(
  coin: Pick<WalletUtxo, 'confirmations' | 'lockStartTime'>,
  older: number,
  tip: ChainTip,
): RelativeLock | null {
  const lock = relativeLockOf(older)

  if (coin.confirmations === 0) return null
  if (lock.kind === 'blocks') {
    return { kind: 'blocks', blocks: Math.max(0, lock.blocks - coin.confirmations) }
  }
  if (coin.lockStartTime === null) return null

  return {
    kind: 'time',
    seconds: Math.max(0, lock.seconds - (tip.tipMedianTime - coin.lockStartTime)),
  }
}

// Whether a transaction with this lock time can enter the next block.
export function absoluteLockReached(after: number, tip: ChainTip): boolean {
  const lock = absoluteLockOf(after)

  if (lock.kind === 'height') return tip.tipHeight >= lock.height

  return tip.tipMedianTime > lock.time
}

// What is left of a lock time, in blocks or seconds, 0 once it's reached.
export function absoluteLockRemaining(after: number, tip: ChainTip): RelativeLock {
  const lock = absoluteLockOf(after)

  if (lock.kind === 'height') {
    return { kind: 'blocks', blocks: Math.max(0, lock.height - tip.tipHeight) }
  }

  return { kind: 'time', seconds: Math.max(0, lock.time + 1 - tip.tipMedianTime) }
}

function isRuleProtected(utxo: WalletUtxo): boolean {
  if (utxo.role === 'single') return carriesInscriptions(utxo)
  if (utxo.role === 'ordinals') return true

  return utxo.spend.kind === 'script' && carriesInscriptions(utxo)
}

function ruleReasons(utxo: WalletUtxo): ProtectionReason[] {
  if (utxo.role === 'single') return assetReasons(utxo)
  if (utxo.spend.kind === 'script') return [...laneReasons(utxo), ...assetReasons(utxo)]

  return laneReasons(utxo)
}

function laneReasons(utxo: WalletUtxo): ProtectionReason[] {
  return utxo.role === 'ordinals' ? ['ordinals-address'] : []
}

function assetReasons(utxo: WalletUtxo): ProtectionReason[] {
  return carriesInscriptions(utxo) ? ['inscription'] : []
}
