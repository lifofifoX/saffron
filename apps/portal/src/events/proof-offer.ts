import type { KeySource, WalletState } from './wallet-events'

export type ProofOffer = {
  slots: number[] // the filled slots
  suggested: number
}

// Keys this account read from Saffron or a Ledger are the ones it can prove.
const provableSources: readonly KeySource[] = ['saffron', 'ledger']

// What the proof card offers, or null when it has nothing to ask. It asks an account that is no
// member yet, once the wallet is complete or the account added a key; a member claims any other key
// it holds on that key's own row, so the card doesn't ask on every page. It suggests a key the
// account added from Saffron or a Ledger first, then any key it added, then the first slot.
export function proofOffer(
  { slots, members }: Pick<WalletState, 'slots' | 'members'>,
  me: string,
  addedHere: ReadonlyMap<number, string>,
): ProofOffer | null {
  if (me === '' || (members.get(me) ?? []).length > 0) return null

  const filled = slots.flatMap((slot, position) => (slot ? [{ position, ...slot }] : []))
  const added = filled.filter((slot) => addedHere.get(slot.position) === slot.key)
  const provable = added.filter((slot) => provableSources.includes(slot.source))
  const complete = slots.every((slot) => slot !== null)
  const suggested = provable[0] ?? added[0] ?? filled[0]

  if (!suggested || !(complete || added.length > 0)) return null

  return { slots: filled.map((slot) => slot.position), suggested: suggested.position }
}
