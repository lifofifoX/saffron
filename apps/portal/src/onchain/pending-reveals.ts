import { hex } from '@scure/base'

// A backup whose commit Saffron was asked to pay, kept in this browser until its reveal is in a
// block, so a page closed meanwhile still finishes it, and the commit isn't lost: until then the
// reveal can be dropped, or the payment it spends replaced, and only this key reveals the commit
// again. The reveal key spends only that commit, so one that waits is never written over: a wallet
// keeps a list, by its descriptor checksum, each one found by its commit's address.
export type PendingReveal = {
  revealKey: Uint8Array
  text: string
  tags: string[]
  address: string
  amount: bigint
  commitTxid: string | null // once Saffron answered that it paid
  attemptedInscriptionId: string | null // the last reveal's, from just before its broadcast
  inscriptionId: string | null // while the last look found the reveal out
}

type StoredReveal = Omit<
  PendingReveal,
  'revealKey' | 'amount' | 'commitTxid' | 'attemptedInscriptionId'
> & {
  revealKey: string
  amount: string
  commitTxid?: string | null // absent in one stored before Saffron's answer was kept
  attemptedInscriptionId?: string | null // older records kept only the ID after broadcast
}

const storageKey = 'saffron-portal-pending-reveals'

export function pendingReveals(checksum: string): PendingReveal[] {
  return storedOf(checksum).map((stored) => ({
    ...stored,
    revealKey: hex.decode(stored.revealKey),
    amount: BigInt(stored.amount),
    commitTxid: stored.commitTxid ?? null,
    attemptedInscriptionId: stored.attemptedInscriptionId ?? stored.inscriptionId,
  }))
}

// Adds a reveal, or writes what is now known of the one at its address.
export function savePendingReveal(checksum: string, reveal: PendingReveal): void {
  const stored: StoredReveal = {
    ...reveal,
    revealKey: hex.encode(reveal.revealKey),
    amount: String(reveal.amount),
  }
  const others = storedOf(checksum).filter((other) => other.address !== reveal.address)

  store(checksum, [...others, stored])
}

export function forgetPendingReveal(checksum: string, address: string): void {
  store(
    checksum,
    storedOf(checksum).filter((stored) => stored.address !== address),
  )
}

// One stored before a wallet kept a list is a list of one.
function storedOf(checksum: string): StoredReveal[] {
  const stored = storedReveals()[checksum]

  return stored ? [stored].flat() : []
}

function store(checksum: string, reveals: StoredReveal[]): void {
  const { [checksum]: _replaced, ...rest } = storedReveals()

  localStorage.setItem(
    storageKey,
    JSON.stringify(reveals.length > 0 ? { ...rest, [checksum]: reveals } : rest),
  )
}

function storedReveals(): Record<string, StoredReveal | StoredReveal[]> {
  return JSON.parse(localStorage.getItem(storageKey) ?? '{}') as Record<
    string,
    StoredReveal | StoredReveal[]
  >
}
