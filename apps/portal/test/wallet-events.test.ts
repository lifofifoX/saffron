import {
  keyExpressionAt,
  memberStatement,
  mnemonicToSeed,
  networks,
  privateKeysAt,
  publicKeysAt,
  signLegacyMessage,
  slotProofOf,
  slotProofRequest,
} from '@saffron/core'
import { base64 } from '@scure/base'
import { p2ms, p2wsh, Transaction } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import {
  foldEvents,
  type PostedEvent,
  parseWalletEvent,
  proofPosting,
  provesSlot,
  type SetupEvent,
  slotsWithSent,
  type WalletEvent,
} from '../src/events/wallet-events'
import { slotLabelsOf } from '../src/setup/setup-text'
import { foldWallet, memberAuthor, posted, statementWallet, testWalletId } from './posted-events'

const setup: SetupEvent = {
  kind: 'setup',
  name: 'Family',
  network: 'regtest',
  context: 'tr',
  text: 'thresh(2,pk(Alice),pk(Bob),pk(Carol))',
  keyNames: null,
  createdAtHeight: 100,
}
const key =
  "[4ba43603/87'/1'/0']tpubDCyFWFNK7B8U86EyYer1ejGN2fKiQzq5ZV7u2aFmje24AGm9T9fDewjBiPY7Wnws8RoNYUkib22ymsiNxhqSnhxdGSJe5PP6kJgpW4XuQB1"

describe('wallet events', () => {
  it('keeps the first setup, and the first key in each slot', () => {
    const state = foldWallet([
      { kind: 'key', slot: 0, key: 'early', source: 'pasted' },
      setup,
      { ...setup, name: 'Replaced' },
      { kind: 'key', slot: 0, key: 'first', source: 'pasted' },
      { kind: 'key', slot: 2, key: 'third', source: 'saffron' },
      { kind: 'key', slot: 0, key: 'again', source: 'saffron' },
      { kind: 'key', slot: 3, key: 'outside', source: 'pasted' },
    ])

    expect(state.setup?.name).toBe('Family')
    expect(state.slots).toEqual([
      { key: 'first', source: 'pasted' },
      null,
      { key: 'third', source: 'saffron' },
    ])
  })

  it('opens a slot for each key the policy names', () => {
    const named: SetupEvent = { ...setup, text: 'and(pk(A),or(pk(B),older(1000)))' }

    expect(parseWalletEvent(JSON.parse(JSON.stringify(named)))).toEqual(named)
    expect(foldWallet([named]).slots).toEqual([null, null])
  })

  it('keeps a key out of a second slot', () => {
    const state = foldWallet([
      setup,
      { kind: 'key', slot: 0, key, source: 'saffron' },
      { kind: 'key', slot: 1, key, source: 'saffron' },
    ])

    expect(state.slots).toEqual([{ key, source: 'saffron' }, null, null])
  })

  // The engine refuses a wallet that lists a key twice, which would leave it unbuildable for good.
  it('keeps a key written with another origin out of a second slot', () => {
    const state = foldWallet([
      setup,
      { kind: 'key', slot: 0, key, source: 'saffron' },
      { kind: 'key', slot: 1, key: key.replace('4ba43603', '00000000'), source: 'pasted' },
    ])

    expect(state.slots).toEqual([{ key, source: 'saffron' }, null, null])
  })

  it('reads only well-formed events', () => {
    expect(parseWalletEvent(JSON.parse(JSON.stringify(setup)))).toEqual(setup)
    expect(parseWalletEvent({ kind: 'key', slot: 1, key, source: 'pasted' })).toEqual({
      kind: 'key',
      slot: 1,
      key,
      source: 'pasted',
    })
    expect(parseWalletEvent({ kind: 'key', slot: -1, key, source: 'pasted' })).toBeNull()
    expect(parseWalletEvent({ kind: 'key', slot: 1, key, source: 'ledger' })).toEqual({
      kind: 'key',
      slot: 1,
      key,
      source: 'ledger',
    })
    expect(parseWalletEvent({ kind: 'key', slot: 1, key, source: 'device' })).toBeNull()
    expect(
      parseWalletEvent({
        kind: 'key',
        slot: 1,
        key: key.replace('4ba4', '4BA4'),
        source: 'pasted',
      }),
    ).toBeNull()
    expect(parseWalletEvent({ kind: 'key', slot: 1, key: 'k', source: 'pasted' })).toBeNull()
    expect(parseWalletEvent({ ...setup, network: 'testnet' })).toBeNull()
    expect(parseWalletEvent({ ...setup, createdAtHeight: -1 })).toBeNull()
    expect(parseWalletEvent({ ...setup, context: 'tr', text: 'wsh(pk(@0/**))' })).toBeNull()
    expect(parseWalletEvent({ ...setup, text: 'older(10)' })).toBeNull()
    expect(parseWalletEvent({ ...setup, text: 7 })).toBeNull()
    expect(parseWalletEvent({ ...setup, text: undefined })).toBeNull()
    expect(parseWalletEvent('setup')).toBeNull()
  })

  it('names the slots of a restored descriptor', () => {
    const restored: SetupEvent = {
      ...setup,
      text: 'tr(@0/**,pk(@1/**))',
      keyNames: ['Cold', 'Hot'],
    }
    const { keyNames: _, ...withoutNames } = setup

    expect(parseWalletEvent(JSON.parse(JSON.stringify(restored)))).toEqual(restored)
    expect(foldWallet([restored]).names).toEqual(['Cold', 'Hot'])
    expect(foldWallet([setup]).names).toEqual(['Alice', 'Bob', 'Carol'])
    expect(parseWalletEvent(withoutNames)).toBeNull()
    expect(parseWalletEvent({ ...restored, keyNames: ['Cold'] })).toBeNull()
    expect(parseWalletEvent({ ...restored, keyNames: ['Cold', 'x'.repeat(21)] })).toBeNull()
    expect(parseWalletEvent({ ...setup, keyNames: ['Bob', 'Alice', 'Carol'] })).toBeNull()
  })

  it('shows a slot nobody named, or that an older backup numbered, as its letter', () => {
    const unnamed: SetupEvent = { ...setup, text: 'tr(@0/**,pk(@1/**))', keyNames: ['', 'Hot'] }
    const numbered: SetupEvent = { ...unnamed, keyNames: ['Key @0', 'Key @1'] }

    expect(parseWalletEvent(JSON.parse(JSON.stringify(unnamed)))).toEqual(unnamed)
    expect(slotLabelsOf(foldWallet([unnamed]).names)).toEqual(['Key A', 'Hot'])
    expect(foldWallet([numbered]).names).toEqual(['', ''])
    expect(slotLabelsOf(foldWallet([numbered]).names)).toEqual(['Key A', 'Key B'])
  })

  it('makes a member of an author who signed the statement with a slot key, for that wallet', async () => {
    const seed = await mnemonicToSeed(`${'zoo '.repeat(11)}wrong`, '')
    const keyAt = (account: number) =>
      keyExpressionAt(seed, `m/87'/1'/${account}'`, networks.regtest)
    const signedBy = (account: number, statement: Parameters<typeof memberStatement>[0]) => {
      const [privateKey] = privateKeysAt(seed, [`m/87'/1'/${account}'`]).values()

      return signLegacyMessage(memberStatement(statement), privateKey as Uint8Array)
    }
    const other = 'OOOOOOOOOOOOOOOOOOOOOO'
    const proof = (slot: number, signature: string): WalletEvent => ({
      kind: 'member',
      slot,
      signature,
    })
    const mine = signedBy(0, { ...statementWallet, author: memberAuthor, slot: 1 })
    const log: PostedEvent[] = [
      ...posted([
        proof(1, mine),
        setup,
        { kind: 'key', slot: 1, key: keyAt(0), source: 'saffron' },
        { kind: 'key', slot: 2, key: keyAt(1), source: 'pasted' },
        proof(2, signedBy(0, { ...statementWallet, author: memberAuthor, slot: 2 })),
        proof(0, signedBy(2, { ...statementWallet, author: memberAuthor, slot: 0 })),
      ]),
      // Only an author's first claim on a slot is checked, so this right one comes too late.
      ...posted([proof(2, signedBy(1, { ...statementWallet, author: memberAuthor, slot: 2 }))]),
      ...posted([proof(1, mine)], other),
      ...posted(
        [
          proof(
            2,
            signedBy(1, {
              ...statementWallet,
              walletId: 'AAAAAAAAAAAAAAAAAAAAAA',
              author: other,
              slot: 2,
            }),
          ),
        ],
        other,
      ),
    ]

    expect(parseWalletEvent(JSON.parse(JSON.stringify(proof(1, mine))))).toEqual(proof(1, mine))
    expect(parseWalletEvent(proof(1, 'not a signature'))).toBeNull()
    expect(foldEvents(log, statementWallet).members).toEqual(new Map([[memberAuthor, [1]]]))
    expect(foldEvents(log, statementWallet).members).toEqual(new Map([[memberAuthor, [1]]]))

    const state = foldEvents(log, statementWallet)
    const claim = (slot: number, signature: string) => ({
      author: memberAuthor,
      event: { kind: 'member' as const, slot, signature },
    })
    const elsewhere = { ...statementWallet, portal: 'https://elsewhere.test' }

    expect(provesSlot(state, statementWallet, claim(1, mine))).toBe(true)
    expect(provesSlot(state, statementWallet, claim(2, mine))).toBe(false)
    expect(provesSlot(state, statementWallet, { ...claim(1, mine), author: other })).toBe(false)
    expect(
      provesSlot(state, { ...statementWallet, walletId: 'AAAAAAAAAAAAAAAAAAAAAA' }, claim(1, mine)),
    ).toBe(false)
    expect(provesSlot(state, elsewhere, claim(1, mine))).toBe(false)
    expect(provesSlot(state, statementWallet, claim(0, mine))).toBe(false)
  })

  // Share & confirm posts a key and its proof together, before the relay sends the key back.
  it('checks a proof posted right behind its key against that key', async () => {
    const seed = await mnemonicToSeed(`${'zoo '.repeat(11)}wrong`, '')
    const keyAt = (account: number) =>
      keyExpressionAt(seed, `m/87'/1'/${account}'`, networks.regtest)
    const [privateKey] = privateKeysAt(seed, ["m/87'/1'/0'"]).values()
    const claim = {
      author: memberAuthor,
      event: {
        kind: 'member' as const,
        slot: 0,
        signature: signLegacyMessage(
          memberStatement({ ...statementWallet, author: memberAuthor, slot: 0 }),
          privateKey as Uint8Array,
        ),
      },
    }
    const sent = new Map([[0, { key: keyAt(0), source: 'saffron' as const }]])
    const empty = foldWallet([setup])
    const taken = foldWallet([setup, { kind: 'key', slot: 0, key: keyAt(1), source: 'pasted' }])
    const withSent = (state: typeof empty) => ({
      setup: state.setup,
      slots: slotsWithSent(state.slots, sent),
    })

    expect(provesSlot(empty, statementWallet, claim)).toBe(false)
    expect(provesSlot(withSent(empty), statementWallet, claim)).toBe(true)
    // Another member's key got there first, so the proof isn't posted against it.
    expect(withSent(taken).slots[0]?.key).toBe(keyAt(1))
    expect(provesSlot(withSent(taken), statementWallet, claim)).toBe(false)
  })

  // Another member's key may reach the slot first while this account's is on its way. A proof of
  // the key that lost would be the account's one claim on the slot the log ever checks, so the
  // proof waits for the relay to send the key back.
  it('holds a proof posted behind its key until the log has that key', async () => {
    const seed = await mnemonicToSeed(`${'zoo '.repeat(11)}wrong`, '')
    const keyAt = (account: number) =>
      keyExpressionAt(seed, `m/87'/1'/${account}'`, networks.regtest)
    const [privateKey] = privateKeysAt(seed, ["m/87'/1'/0'"]).values()
    const claim = {
      author: memberAuthor,
      event: {
        kind: 'member' as const,
        slot: 0,
        signature: signLegacyMessage(
          memberStatement({ ...statementWallet, author: memberAuthor, slot: 0 }),
          privateKey as Uint8Array,
        ),
      },
    }
    const sent = new Map([[0, { key: keyAt(0), source: 'saffron' as const }]])
    const empty = foldWallet([setup])
    const mine = foldWallet([setup, { kind: 'key', slot: 0, key: keyAt(0), source: 'saffron' }])
    const taken = foldWallet([setup, { kind: 'key', slot: 0, key: keyAt(1), source: 'pasted' }])

    expect(proofPosting(empty, sent, statementWallet, claim)).toBe('hold')
    expect(proofPosting(empty, new Map(), statementWallet, claim)).toBe('refuse')
    expect(proofPosting(mine, sent, statementWallet, claim)).toBe('post')
    expect(proofPosting(mine, new Map(), statementWallet, claim)).toBe('post')
    expect(proofPosting(taken, sent, statementWallet, claim)).toBe('refuse')
  })

  // A portal that got a member's key to sign for it could otherwise post the proof at the
  // wallet's own portal, as the member's slot held by its own author.
  it('makes no member of an author whose proof names another portal', async () => {
    const seed = await mnemonicToSeed(`${'zoo '.repeat(11)}wrong`, '')
    const key = keyExpressionAt(seed, "m/87'/1'/0'", networks.regtest)
    const [privateKey] = privateKeysAt(seed, ["m/87'/1'/0'"]).values()
    const statement = {
      portal: 'https://elsewhere.test',
      walletId: testWalletId,
      author: memberAuthor,
      slot: 1,
    }
    const signature = signLegacyMessage(memberStatement(statement), privateKey as Uint8Array)
    // Fresh events for each portal: a page checks each claim it read once.
    const log = () =>
      posted([
        setup,
        { kind: 'key', slot: 1, key, source: 'saffron' },
        { kind: 'member', slot: 1, signature },
      ])

    expect(foldEvents(log(), statementWallet).members).toEqual(new Map())
    expect(foldEvents(log(), { ...statementWallet, portal: statement.portal }).members).toEqual(
      new Map([[memberAuthor, [1]]]),
    )
  })

  it('makes a member of an author whose wallet signed a proof PSBT with the slot key', async () => {
    const seed = await mnemonicToSeed(`${'zoo '.repeat(11)}wrong`, '')
    const key = keyExpressionAt(seed, "m/87'/1'/0'", networks.regtest)
    const [receiveKey] = publicKeysAt(seed, ["m/87'/1'/0'/0/0"])
    const [privateKey] = privateKeysAt(seed, ["m/87'/1'/0'/0/0"]).values()
    const statement = { ...statementWallet, author: memberAuthor, slot: 1 }
    const payment = p2wsh(p2ms(1, [receiveKey as Uint8Array]))
    const request = Transaction.fromPSBT(
      base64.decode(
        slotProofRequest(statement, { scriptPubKey: payment.script, lockTime: 0, sequence: 0 }),
      ),
      { allowUnknownOutputs: true },
    )

    request.updateInput(0, { witnessScript: payment.witnessScript })
    request.signIdx(privateKey as Uint8Array, 0)

    const proof = slotProofOf(
      base64.encode(request.toPSBT()),
      statement,
      key.slice(key.indexOf(']') + 1),
      networks.regtest,
    )
    const event: WalletEvent = { kind: 'member', slot: 1, proof }
    const state = foldEvents(
      posted([setup, { kind: 'key', slot: 1, key, source: 'pasted' }, event]),
      statementWallet,
    )

    expect(parseWalletEvent(JSON.parse(JSON.stringify(event)))).toEqual(event)
    expect(state.members).toEqual(new Map([[memberAuthor, [1]]]))
    expect(parseWalletEvent({ ...event, signature: 'x' })).toBeNull()
    expect(parseWalletEvent({ ...event, proof: 'A'.repeat(20_000) })).toBeNull()
    const other = keyExpressionAt(seed, "m/87'/1'/1'", networks.regtest)
    const elsewhere = posted([
      setup,
      { kind: 'key', slot: 1, key, source: 'pasted' },
      { kind: 'key', slot: 2, key: other, source: 'pasted' },
      { ...event, slot: 2 },
    ])

    expect(foldEvents(elsewhere, statementWallet).members).toEqual(new Map())
    expect(
      foldEvents(posted([setup, { kind: 'key', slot: 1, key, source: 'pasted' }, { ...event }]), {
        ...statementWallet,
        portal: 'https://elsewhere.test',
      }).members,
    ).toEqual(new Map())
  })

  it("counts members' names for slots, the latest last, unless another slot has it", async () => {
    const seed = await mnemonicToSeed(`${'zoo '.repeat(11)}wrong`, '')
    const path = (account: number) => `m/87'/1'/${account}'`
    const keyAt = (account: number) => keyExpressionAt(seed, path(account), networks.regtest)
    const proof = (author: string, slot: number): WalletEvent => {
      const [privateKey] = privateKeysAt(seed, [path(slot)]).values()
      const statement = memberStatement({ ...statementWallet, author, slot })

      return {
        kind: 'member',
        slot,
        signature: signLegacyMessage(statement, privateKey as Uint8Array),
      }
    }
    const other = 'OOOOOOOOOOOOOOOOOOOOOO'
    const stranger = 'SSSSSSSSSSSSSSSSSSSSSS'
    const rename = (slot: number, name: string): WalletEvent => ({ kind: 'name', slot, name })
    const log: PostedEvent[] = [
      ...posted([
        setup,
        { kind: 'key', slot: 0, key: keyAt(0), source: 'saffron' },
        { kind: 'key', slot: 1, key: keyAt(1), source: 'pasted' },
        { kind: 'key', slot: 2, key: keyAt(2), source: 'pasted' },
      ]),
      ...posted([rename(0, 'Mallory'), rename(9, 'Outside')], stranger),
      ...posted([rename(2, 'Early')], other),
      ...posted([
        proof(memberAuthor, 0),
        rename(1, 'Bank'),
        rename(1, 'Lawyer'),
        rename(1, 'Alice'),
      ]),
      ...posted([proof(other, 2)], other),
    ]

    expect(foldEvents(log, statementWallet).names).toEqual(['Alice', 'Lawyer', 'Early'])
    expect(parseWalletEvent(rename(1, 'Bank'))).toEqual(rename(1, 'Bank'))
    expect(parseWalletEvent(rename(1, 'Cold key'))).toBeNull()
    expect(parseWalletEvent(rename(1, ''))).toBeNull()
    expect(parseWalletEvent(rename(-1, 'Bank'))).toBeNull()
  })
})
