import {
  isCount,
  isLegacySignature,
  type MemberStatement,
  maximumSlotProofLength,
  networks,
  verifyMemberProof,
  verifySlotProof,
} from '@saffron/core'
import {
  type CompileRequest,
  distinctKeyNames,
  isKeyName,
  keyNameProblem,
  type MiniscriptNetwork,
  maximumWalletNameLength,
  writtenKeyName,
} from '@saffron/miniscript'
import { portalNetwork } from '../config'
import { extendedKeyOf, normalizedKey } from '../setup/key-expression'
import { contextFor, namesItsKeys, setupTextProblem, slotNamesOf } from '../setup/setup-text'
import { parseTransactionEvent, type TransactionEvent } from './transaction-events'

// Members post events to the wallet and every member folds them the same way, in the relay's
// order, with the relay's name for who posted each. The first setup and the first key in each
// slot are the wallet's for good: anyone with the link can fill an empty slot, but none can swap a
// key another added. A key already in a slot can't fill another, whatever origin it is written
// with, since the engine refuses a wallet that lists a key twice. A member is whoever proves they hold a slot's key, by a signature
// of that key over a statement naming this portal, the wallet, themselves and the slot. Members may
// rename any slot; the latest name counts, unless another slot has it.

const keySources = ['saffron', 'pasted', 'ledger', 'bsms', 'backup'] as const

export type KeySource = (typeof keySources)[number]

export type SetupEvent = {
  kind: 'setup'
  name: string
  network: MiniscriptNetwork
  context: CompileRequest['context']
  text: string // the policy, miniscript or descriptor
  keyNames: string[] | null // by slot, for a descriptor text, whose keys are numbered; '' for none
  createdAtHeight: number
}

export type KeyEvent = { kind: 'key'; slot: number; key: string; source: KeySource }

// The statement isn't posted: each member writes it from its own portal's origin, the wallet's ID, the
// author and slot. A wallet that signs messages signs it with the slot key's account key; one that
// signs only PSBTs signs a proof PSBT that spends nothing (slot-proof.ts in core).
export type MemberEvent =
  | { kind: 'member'; slot: number; signature: string }
  | { kind: 'member'; slot: number; proof: string }

export type NameEvent = { kind: 'name'; slot: number; name: string }

export type WalletEvent = SetupEvent | KeyEvent | MemberEvent | NameEvent | TransactionEvent

export type PostedEvent = { author: string; event: WalletEvent }

export type SlotKey = { key: string; source: KeySource }

export type WalletState = {
  setup: SetupEvent | null
  slots: (SlotKey | null)[]
  members: ReadonlyMap<string, number[]> // each member's author, and the slots it proved
  names: string[] // each slot's name, '' for one nobody named
}

// The wallet as member statements name it: this portal's origin and the wallet's ID.
export type StatementWallet = Pick<MemberStatement, 'portal' | 'walletId'>

type PostedClaim = { author: string; event: MemberEvent }

type PostedName = { author: string; event: NameEvent }

const maximumSignatureLength = 100

// A slot's key never changes once filled, so each posted claim is checked once per page. The page
// keeps each event it read, so the event is the key; its author is kept to be sure.
const checkedClaims = new WeakMap<MemberEvent, { author: string; holds: boolean }>()

export function foldEvents(posted: readonly PostedEvent[], wallet: StatementWallet): WalletState {
  let setup: SetupEvent | null = null
  let slots: (SlotKey | null)[] = []
  const claims: PostedClaim[] = []
  const renames: PostedName[] = []

  for (const entry of posted) {
    const { event } = entry

    if (event.kind === 'setup') {
      if (setup) continue

      setup = event
      slots = slotNamesOf(event.text).map(() => null)
      continue
    }

    if (event.kind === 'member') {
      claims.push({ author: entry.author, event })
      continue
    }

    if (event.kind === 'name') {
      renames.push({ author: entry.author, event })
      continue
    }

    if (event.kind !== 'key') continue
    if (event.slot >= slots.length || slots[event.slot]) continue
    if (holdsKey(slots, event.key)) continue

    slots[event.slot] = { key: event.key, source: event.source }
  }

  if (!setup) return { setup, slots, members: new Map(), names: [] }

  const members = provenMembers(claims, slots, wallet, setup)

  return { setup, slots, members, names: slotNames(setup, renames, members) }
}

// Whether a slot already holds this key, whatever origin either is written with.
export function holdsKey(slots: readonly (SlotKey | null)[], key: string): boolean {
  return slots.some((slot) => slot !== null && extendedKeyOf(slot.key) === extendedKeyOf(key))
}

export function isMember(state: Pick<WalletState, 'members'>, author: string): boolean {
  return state.members.has(author)
}

// Whether a member event proves its slot's key for this author, as the portal checks before posting.
export function provesSlot(
  { setup, slots }: { setup: SetupEvent | null; slots: readonly (SlotKey | null)[] },
  wallet: StatementWallet,
  { author, event }: PostedClaim,
): boolean {
  const key = slots[event.slot]?.key

  if (!setup || !key) return false

  const statement = { ...wallet, author, slot: event.slot }
  const network = networks[setup.network]

  return 'signature' in event
    ? verifyMemberProof(statement, event.signature, extendedKeyOf(key), network)
    : verifySlotProof(statement, event.proof, extendedKeyOf(key), network)
}

// The slots once the relay sends back the keys this account just posted, so a key or a proof that
// follows one is checked against it. A slot's first key stays, so one the log has wins.
export function slotsWithSent(
  slots: readonly (SlotKey | null)[],
  sent: ReadonlyMap<number, SlotKey>,
): (SlotKey | null)[] {
  return slots.map((slot, position) => slot ?? sent.get(position) ?? null)
}

// What becomes of a proof as its account posts it. One for the key the log holds in its slot is
// posted. One for a key the account just sent, which the relay hasn't sent back, is held until it
// does: another member's key may reach the slot first, and an author's first claim on a slot is
// the only one ever checked, so a proof of the key that lost would keep the account from proving
// the one that won. Any other proves nothing, and is refused.
export function proofPosting(
  state: Pick<WalletState, 'setup' | 'slots'>,
  sent: ReadonlyMap<number, SlotKey>,
  wallet: StatementWallet,
  claim: PostedClaim,
): 'post' | 'hold' | 'refuse' {
  const logged = Boolean(state.slots[claim.event.slot])
  const slots = logged ? state.slots : slotsWithSent(state.slots, sent)

  if (!provesSlot({ setup: state.setup, slots }, wallet, claim)) return 'refuse'

  return logged ? 'post' : 'hold'
}

// A slot's key is the wallet's for good once filled, so a proof can come before or after its key.
// Only an author's first claim on a filled slot is checked, so junk claims cost one check each.
function provenMembers(
  claims: readonly PostedClaim[],
  slots: readonly (SlotKey | null)[],
  wallet: StatementWallet,
  setup: SetupEvent,
): Map<string, number[]> {
  const members = new Map<string, number[]>()
  const claimed = new Set<string>()

  for (const claim of claims) {
    const { author, event } = claim
    const pair = `${author} ${event.slot}`

    if (!slots[event.slot] || claimed.has(pair)) continue

    claimed.add(pair)

    const checked = checkedClaims.get(event)
    const holds =
      checked?.author === author ? checked.holds : provesSlot({ setup, slots }, wallet, claim)

    checkedClaims.set(event, { author, holds })

    if (holds) members.set(author, [...(members.get(author) ?? []), event.slot])
  }

  return members
}

export function parseWalletEvent(value: unknown): WalletEvent | null {
  if (!isRecord(value)) return null

  if (value.kind === 'key') {
    const { slot, key, source } = value

    if (!isCount(slot)) return null
    if (typeof key !== 'string' || normalizedKey(key) !== key) return null
    if (!keySources.includes(source as KeySource)) return null

    return { kind: 'key', slot, key, source: source as KeySource }
  }

  if (value.kind === 'name') {
    const { slot, name } = value

    if (!isCount(slot) || typeof name !== 'string' || !writtenKeyName.test(name)) return null

    return { kind: 'name', slot, name }
  }

  if (value.kind === 'member') {
    const { slot, signature, proof } = value

    if (!isCount(slot)) return null

    if (typeof proof === 'string' && signature === undefined) {
      return proof.length <= maximumSlotProofLength ? { kind: 'member', slot, proof } : null
    }

    if (typeof signature !== 'string' || proof !== undefined) return null
    if (signature.length > maximumSignatureLength || !isLegacySignature(signature)) return null

    return { kind: 'member', slot, signature }
  }

  if (value.kind !== 'setup') return parseTransactionEvent(value)

  const { name, network, context, text, keyNames, createdAtHeight } = value

  if (typeof name !== 'string' || name.length > maximumWalletNameLength) return null
  if (network !== portalNetwork) return null
  if (context !== 'tr' && context !== 'wsh') return null
  if (typeof text !== 'string' || setupTextProblem(text)) return null
  if (context !== contextFor(text, context)) return null
  if (keyNames !== null && !isSlotNames(keyNames, text)) return null
  if (!isCount(createdAtHeight)) return null

  return {
    kind: 'setup',
    name,
    network: network as MiniscriptNetwork,
    context,
    text,
    keyNames,
    createdAtHeight,
  }
}

// The setup's names, or the ones its text gives, then each member's renames in order, whenever
// the member proved a key.
function slotNames(
  setup: SetupEvent,
  renames: readonly PostedName[],
  members: ReadonlyMap<string, number[]>,
): string[] {
  const names = distinctKeyNames(setup.keyNames ?? slotNamesOf(setup.text))

  for (const { author, event } of renames) {
    if (!members.has(author) || event.slot >= names.length) continue
    if (keyNameProblem(names, event.slot, event.name) === null) names[event.slot] = event.name
  }

  return names
}

// Only a text whose keys are numbered takes names apart from it.
function isSlotNames(value: unknown, text: string): value is string[] {
  return (
    !namesItsKeys(text) &&
    Array.isArray(value) &&
    value.length === slotNamesOf(text).length &&
    value.every(isKeyName)
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
