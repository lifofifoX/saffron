import { extendedKeyOf } from '../setup/key-expression'
import type { SlotKey } from './wallet-events'

// The key this account added to each slot, at the slot that key fills now: a wallet set up again
// numbers its slots afresh, and every member's list still has the old numbers. A key still at its
// slot stays there; a key the wallet doesn't hold stays at the slot it was added to, where another
// key reached first, unless one of the account's keys moved there.
export function addedHereOf(
  myKeys: ReadonlyMap<number, string>,
  slots: readonly (Pick<SlotKey, 'key'> | null)[],
): ReadonlyMap<number, string> {
  const added = new Map<number, string>()
  const lost: [number, string][] = []

  for (const [slot, key] of myKeys) {
    const position =
      slots[slot]?.key === key
        ? slot
        : slots.findIndex(
            (filled) => filled !== null && extendedKeyOf(filled.key) === extendedKeyOf(key),
          )
    const filled = slots[position]

    if (filled) added.set(position, filled.key)
    else lost.push([slot, key])
  }

  for (const [slot, key] of lost) {
    if (!added.has(slot)) added.set(slot, key)
  }

  return added
}
