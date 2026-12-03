import { describe, expect, it } from 'vitest'
import { addedHereOf } from '../src/events/added-here'
import { accountKey } from './wallet-fixtures'

describe('addedHereOf', () => {
  it('finds each key the account added at the slot it fills now', () => {
    const mine = new Map([
      [0, accountKey(1)],
      [1, accountKey(2)],
    ])
    const slots = [{ key: accountKey(3) }, { key: accountKey(1) }, { key: accountKey(2) }]

    expect(addedHereOf(mine, slots)).toEqual(
      new Map([
        [1, accountKey(1)],
        [2, accountKey(2)],
      ]),
    )
  })

  it('prefers the slot a key was added to over a twin of its xpub elsewhere', () => {
    const twin = accountKey(1).replace(/^\[[0-9a-f]{8}/, '[00000000')
    const slots = [{ key: twin }, { key: accountKey(1) }]

    expect(addedHereOf(new Map([[1, accountKey(1)]]), slots)).toEqual(new Map([[1, accountKey(1)]]))
  })

  it('lets a key that moved keep its new slot over one the wallet lacks', () => {
    const mine = new Map([
      [0, accountKey(3)],
      [1, accountKey(1)],
    ])
    const slots = [{ key: accountKey(1) }, { key: accountKey(2) }]

    expect(addedHereOf(mine, slots)).toEqual(new Map([[0, accountKey(1)]]))
  })

  it('keeps a key the wallet lacks at the slot another key reached first', () => {
    const slots = [{ key: accountKey(3) }, null]

    expect(addedHereOf(new Map([[0, accountKey(1)]]), slots)).toEqual(new Map([[0, accountKey(1)]]))
  })
})
