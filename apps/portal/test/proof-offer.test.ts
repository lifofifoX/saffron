import { describe, expect, it } from 'vitest'
import { proofOffer } from '../src/events/proof-offer'
import type { KeySource, SlotKey, WalletState } from '../src/events/wallet-events'
import { memberAuthor } from './posted-events'
import { accountKey } from './wallet-fixtures'

const filled = (position: number, source: KeySource): SlotKey => ({
  key: accountKey(position),
  source,
})

function stateWith(
  slots: (SlotKey | null)[],
  proven: number[] = [],
): Pick<WalletState, 'slots' | 'members'> {
  return { slots, members: new Map(proven.length ? [[memberAuthor, proven]] : []) }
}

function added(...positions: number[]): ReadonlyMap<number, string> {
  return new Map(positions.map((position) => [position, accountKey(position)]))
}

describe('which keys the proof card offers', () => {
  it('waits for a complete wallet or a key of this account, then suggests a key Saffron or a Ledger gave', () => {
    const incomplete = stateWith([filled(0, 'pasted'), filled(1, 'saffron'), null])
    const complete = stateWith([filled(0, 'pasted'), filled(1, 'saffron'), filled(2, 'ledger')])

    expect(proofOffer(incomplete, memberAuthor, added())).toBeNull()
    expect(proofOffer(incomplete, memberAuthor, added(0, 1))).toEqual({
      slots: [0, 1],
      suggested: 1,
    })
    expect(proofOffer(complete, memberAuthor, added())).toEqual({ slots: [0, 1, 2], suggested: 0 })
    expect(proofOffer(complete, memberAuthor, added(0))).toEqual({
      slots: [0, 1, 2],
      suggested: 0,
    })
    expect(proofOffer(complete, '', added(1))).toBeNull()
  })

  it('asks nothing more of a member, who claims any other key on its own row', () => {
    const slots = [filled(0, 'saffron'), filled(1, 'ledger'), filled(2, 'pasted')]

    expect(proofOffer(stateWith(slots, [0]), memberAuthor, added(0, 1, 2))).toBeNull()
    expect(proofOffer(stateWith(slots, [0, 1]), memberAuthor, added(0, 1, 2))).toBeNull()
  })
})
