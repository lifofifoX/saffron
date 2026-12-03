import { transactionIdOf } from '@saffron/core'
import type { SpendPath } from '@saffron/miniscript'
import { describe, expect, it } from 'vitest'
import { foldProposals } from '../src/events/proposals'
import { type PostedEvent, parseWalletEvent, type WalletEvent } from '../src/events/wallet-events'
import { foldAsMember, foldWallet, memberAuthor } from './posted-events'

const path: SpendPath = {
  branch: { kind: 'script' },
  signers: [{ threshold: 2, keys: [0, 1, 2] }],
  older: null,
  after: null,
  hashes: [],
  sequence: 0xfffffffd,
  lockTime: 0,
  inputWeight: 400,
}
const otherPath: SpendPath = { ...path, signers: [{ threshold: 1, keys: [2] }] }
const analysis = { paths: [path, otherPath] }
const signature = { input: 0, key: 1, signature: 'ab'.repeat(64) }

function outpoint(seed: number, vout = 0): string {
  return `${seed.toString(16).padStart(2, '0').repeat(32)}:${vout}`
}

// An unsigned version 2 transaction spending these outpoints to one P2WPKH output.
function transaction(outpoints: string[], value = 10_000): string {
  const littleEndian = (number: number, bytes: number) =>
    Array.from({ length: bytes }, (_, position) =>
      ((number >> (8 * position)) & 0xff).toString(16).padStart(2, '0'),
    ).join('')
  const inputs = outpoints.map((entry) => {
    const [txid = '', vout = '0'] = entry.split(':')
    const reversed = (txid.match(/../g) ?? []).reverse().join('')

    return `${reversed}${littleEndian(Number(vout), 4)}00fdffffff`
  })
  const output = `${littleEndian(value, 4)}00000000160014${'11'.repeat(20)}`

  return `02000000${littleEndian(inputs.length, 1)}${inputs.join('')}01${output}00000000`
}

function proposal(outpoints: string[], value?: number) {
  return { kind: 'proposal' as const, transaction: transaction(outpoints, value), path }
}

describe('proposals', () => {
  it('keeps the first proposal for each transaction and path', () => {
    const first = proposal([outpoint(1)])
    const txid = transactionIdOf(first.transaction)
    const folded = foldAsMember(
      [
        first,
        { kind: 'cancel', txid },
        { ...first, path: { ...path } },
        { ...first, path: otherPath },
        { kind: 'signatures', txid, signatures: [signature] },
      ],
      analysis,
    )

    expect(folded).toHaveLength(2)
    expect(folded[0]).toMatchObject({
      txid,
      outpoints: [outpoint(1)],
      pathIndex: 0,
      cancelled: true,
    })
    expect(folded[1]).toMatchObject({ txid, path: otherPath, pathIndex: 1, cancelled: false })
    expect(folded.map((entry) => entry.signatures)).toEqual([
      [{ at: 4, signatures: [signature] }],
      [{ at: 4, signatures: [signature] }],
    ])
  })

  it('lists each coin a proposal spends once, even when its transaction repeats it', () => {
    const [folded] = foldAsMember([proposal([outpoint(1), outpoint(2), outpoint(1)])], analysis)

    expect(folded?.outpoints).toEqual([outpoint(1), outpoint(2)])
  })

  it('records signatures events and whether anyone cancelled', () => {
    const signed = proposal([outpoint(1)])
    const unsigned = proposal([outpoint(2)])
    const signedTxid = transactionIdOf(signed.transaction)
    const unsignedTxid = transactionIdOf(unsigned.transaction)
    const events: WalletEvent[] = [
      { kind: 'signatures', txid: signedTxid, signatures: [signature] },
      signed,
      unsigned,
      { kind: 'signatures', txid: signedTxid, signatures: [signature] },
      { kind: 'signatures', txid: unsignedTxid, signatures: [signature] },
      { kind: 'cancel', txid: unsignedTxid },
    ]
    const folded = foldAsMember(events, analysis)

    expect(folded.map((entry) => [entry.cancelled, entry.signatures.length])).toEqual([
      [false, 1],
      [true, 1],
    ])
    expect(foldWallet(events)).toEqual({ setup: null, slots: [], members: new Map(), names: [] })
  })

  it('reads only well-formed transaction events', () => {
    const event = proposal([outpoint(1)])
    const txid = transactionIdOf(event.transaction)

    expect(parseWalletEvent(JSON.parse(JSON.stringify(event)))).toEqual(event)
    expect(parseWalletEvent({ ...event, transaction: 'not hex' })).toBeNull()
    expect(parseWalletEvent({ ...event, transaction: '0200' })).toBeNull()
    expect(parseWalletEvent({ ...event, path: 'key' })).toBeNull()
    expect(parseWalletEvent({ ...event, path: { ...path, older: '10' } })).toBeNull()
    expect(
      parseWalletEvent(JSON.parse(JSON.stringify({ ...event, path: { ...path, extra: [1] } }))),
    ).toEqual(event)
    expect(parseWalletEvent({ kind: 'signatures', txid, signatures: [signature] })).toEqual({
      kind: 'signatures',
      txid,
      signatures: [signature],
    })
    expect(
      parseWalletEvent({ kind: 'signatures', txid, signatures: [{ ...signature, key: -1 }] }),
    ).toBeNull()
    expect(parseWalletEvent({ kind: 'signatures', txid, signatures: [] })).toBeNull()
    expect(
      parseWalletEvent({
        kind: 'signatures',
        txid,
        signatures: [{ ...signature, signature: 'zz' }],
      }),
    ).toBeNull()
    expect(parseWalletEvent({ kind: 'cancel', txid: txid.toUpperCase() })).toBeNull()
    expect(parseWalletEvent({ kind: 'cancel', txid })).toEqual({ kind: 'cancel', txid })
  })

  it('skips a proposal whose path nests deeper than a real one, so the events still fold', () => {
    let nested: unknown = []

    for (let depth = 0; depth < 20_000; depth += 1) nested = [nested]

    const event = proposal([outpoint(1)])

    expect(parseWalletEvent({ ...event, path: { ...path, signers: nested } })).toBeNull()
    expect(parseWalletEvent({ ...event, path: nested })).toBeNull()
    expect(foldAsMember([event], analysis)).toHaveLength(1)
  })

  it("leaves out a proposal along a path that isn't the wallet's, with its signatures", () => {
    const event = proposal([outpoint(1)])
    const txid = transactionIdOf(event.transaction)
    const madeUp = Array.from({ length: 50 }, (_, position) => ({
      ...event,
      path: { ...path, inputWeight: 401 + position },
    }))
    const folded = foldAsMember(
      [event, ...madeUp, { kind: 'signatures', txid, signatures: [signature] }],
      analysis,
    )

    expect(folded.map((entry) => [entry.pathIndex, entry.signatures.length])).toEqual([[0, 1]])
  })

  it("counts proposals and signatures only from members, and a cancel only from its proposal's author", () => {
    const event = proposal([outpoint(1)])
    const txid = transactionIdOf(event.transaction)
    const other = 'OOOOOOOOOOOOOOOOOOOOOO'
    const stranger = 'SSSSSSSSSSSSSSSSSSSSSS'
    const members = new Map([
      [memberAuthor, [0]],
      [other, [1]],
    ])
    const log: PostedEvent[] = [
      { author: stranger, event: proposal([outpoint(2)]) },
      { author: memberAuthor, event },
      { author: stranger, event: { kind: 'signatures', txid, signatures: [signature] } },
      { author: other, event: { kind: 'signatures', txid, signatures: [signature] } },
      { author: other, event: { kind: 'cancel', txid } },
      { author: stranger, event: { kind: 'cancel', txid } },
    ]
    const [folded, ...rest] = foldProposals(log, analysis, { members })

    expect(rest).toEqual([])
    expect(folded).toMatchObject({
      author: memberAuthor,
      cancelled: false,
      signatures: [{ at: 3, signatures: [signature] }],
    })

    const [withdrawn] = foldProposals(
      [...log, { author: memberAuthor, event: { kind: 'cancel', txid } }],
      analysis,
      { members },
    )

    expect(withdrawn?.cancelled).toBe(true)
  })
})
