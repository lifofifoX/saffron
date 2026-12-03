import { describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { LedgerSigningRequest } from '../src/shared/wallet-types'
import {
  signMessagesOnLedger,
  signOnLedger,
  signPsbtsOnLedger,
} from '../src/ui/ledger/ledger-device'
import { requestsFor, serve, settle } from './popup-render'

vi.mock('@saffron/ledger', () => ({
  withLedger: async (
    _network: unknown,
    _connection: unknown,
    action: (session: object) => unknown,
  ) => action({}),
  signStandardPsbt: async (
    _session: unknown,
    _keys: unknown,
    _psbt: unknown,
    lanes: string[],
    passStarted: (lane: string, position: number) => void,
  ) => {
    lanes.forEach((lane, position) => {
      passStarted(lane, position)
    })

    return [{ inputIndex: lanes.length, publicKey: '', signature: '' }]
  },
  signStandardMessage: async (_session: unknown, _keys: unknown, path: string, text: string) =>
    `${path} ${text}`,
}))

const keys = {
  fingerprint: '00000000',
  ordinalsExtendedPublicKey: '',
  paymentExtendedPublicKey: '',
}

describe('signing on a Ledger', () => {
  it('puts off auto-lock at the start of every pass, however close together', async () => {
    fakeBrowser.reset()

    const passes: string[] = []
    const signingRequest: LedgerSigningRequest = {
      network: 'regtest',
      keys,
      psbtBase64: '',
      lanes: ['ordinals', 'payment'],
    }
    const { requests } = serve((request) => ({
      ok: true,
      result: request.operation === 'send.ledgerRequest' ? signingRequest : null,
    }))

    await signOnLedger('plan', false, (lane, position, count) => {
      passes.push(`${lane} ${position + 1} of ${count}`)
    })
    await settle()

    expect(passes).toEqual(['ordinals 1 of 2', 'payment 2 of 2'])
    expect(requestsFor(requests, 'session.touch')).toBe(2)
  })
})

describe("signing a site's request on a Ledger", () => {
  it('signs each PSBT in turn, a pass a lane, and puts off auto-lock each time', async () => {
    fakeBrowser.reset()

    const passes: string[] = []
    const { requests } = serve(() => ({ ok: true, result: null }))
    const signed = await signPsbtsOnLedger(
      {
        network: 'regtest',
        keys,
        psbts: [
          { psbtBase64: '', lanes: ['ordinals', 'payment'] },
          { psbtBase64: '', lanes: ['payment'] },
        ],
      },
      (psbt, lane, position, count) => passes.push(`${psbt} ${lane} ${position + 1} of ${count}`),
    )

    await settle()

    expect(passes).toEqual(['0 ordinals 1 of 2', '0 payment 2 of 2', '1 payment 1 of 1'])
    expect(signed).toEqual({
      kind: 'psbts',
      psbts: [
        [{ inputIndex: 2, publicKey: '', signature: '' }],
        [{ inputIndex: 1, publicKey: '', signature: '' }],
      ],
    })
    expect(requestsFor(requests, 'session.touch')).toBe(3)
  })

  it('signs each message with the key at the path the window got', async () => {
    fakeBrowser.reset()

    const started: number[] = []

    serve(() => ({ ok: true, result: null }))

    expect(
      await signMessagesOnLedger(
        { network: 'regtest', keys, path: "m/86'/1'/0'/0/0", vaultSession: 3 },
        ['one', 'two'],
        (position) => started.push(position),
      ),
    ).toEqual({
      kind: 'messages',
      messages: ["m/86'/1'/0'/0/0 one", "m/86'/1'/0'/0/0 two"],
      vaultSession: 3,
    })
    expect(started).toEqual([0, 1])
  })
})
