import { base64urlnopad } from '@scure/base'
import { describe, expect, it } from 'vitest'
import { newWalletSecret, walletIdOf } from '../src/events/wallet-keys'
import {
  parseRoute,
  type Route,
  type WalletSection,
  walletLeft,
  walletPath,
} from '../src/ui/routes'

const origin = 'https://portal.example'
const walletId = walletIdOf(newWalletSecret())
const txid = 'ab'.repeat(32)

function routeOf(path: string) {
  return parseRoute(new URL(path, origin))
}

describe('portal routes', () => {
  // What a wallet's page keeps for one visit, as a payment from Saffron's Send is, goes when the
  // route leaves the wallet, whether or not the page had drawn anything of it yet.
  it("says which wallet's page a move leaves, and counts its sections as one page", () => {
    const other = walletIdOf(newWalletSecret())
    const form: Route = { kind: 'wallet', walletId, section: { kind: 'new-proposal' } }
    const overview: Route = { kind: 'wallet', walletId, section: { kind: 'overview' } }

    expect(walletLeft(form, { kind: 'home' })).toBe(walletId)
    expect(walletLeft(form, { kind: 'open', handoff: 'handoff' })).toBe(walletId)
    expect(walletLeft(form, { ...form, walletId: other })).toBe(walletId)
    expect(walletLeft(form, overview)).toBeNull()
    expect(walletLeft(form, form)).toBeNull()
    expect(walletLeft({ kind: 'home' }, form)).toBeNull()
  })

  it('reads back every wallet section it writes', () => {
    const sections: WalletSection[] = [
      { kind: 'overview' },
      { kind: 'proposals' },
      { kind: 'new-proposal' },
      { kind: 'refresh' },
      { kind: 'proposal', proposal: { txid, pathIndex: 2 } },
      { kind: 'replace', proposal: { txid, pathIndex: 0 } },
      { kind: 'receive' },
      { kind: 'settings' },
    ]

    for (const section of sections) {
      expect(routeOf(walletPath(walletId, section))).toEqual({ kind: 'wallet', walletId, section })
    }

    for (const legacy of ['keys', 'policy', 'backup']) {
      expect(routeOf(`/wallets/${walletId}/${legacy}`)).toEqual({
        kind: 'wallet',
        walletId,
        section: { kind: 'settings' },
      })
    }
  })

  it('reads an invite link by its fragment, whatever the path', () => {
    const secret = newWalletSecret()

    expect(routeOf(`/#${secret}`)).toEqual({ kind: 'invite', secret, draft: null })
    expect(routeOf(`/wallets/${walletId}#${secret}`)).toEqual({
      kind: 'invite',
      secret,
      draft: null,
    })
    expect(routeOf(`/?draft=handoff-1#${secret}`)).toEqual({
      kind: 'invite',
      secret,
      draft: 'handoff-1',
    })
    expect(routeOf(`/#${secret.slice(0, 20)}`)).toEqual({ kind: 'incomplete' })
    expect(routeOf('/#%E0%A4%A')).toEqual({ kind: 'incomplete' })
  })

  it('reads a mistyped last character as an incomplete link, not a wallet', () => {
    const secret = base64urlnopad.encode(new Uint8Array(32).fill(7))

    expect(routeOf(`/#${secret.slice(0, 42)}B`)).toEqual({ kind: 'incomplete' })
  })

  it('keeps the pages Saffron and the start page open', () => {
    expect(routeOf('/')).toEqual({ kind: 'home' })
    expect(routeOf('/new')).toEqual({ kind: 'new' })
    expect(routeOf('/?open=abc')).toEqual({ kind: 'open', handoff: 'abc' })
  })

  it('names no page for anything else', () => {
    for (const path of [
      '/wallets',
      '/wallets/short',
      `/wallets/${walletId}/coins`,
      `/wallets/${walletId}/keys/more`,
      `/wallets/${walletId}/proposals/${txid}`,
      `/wallets/${walletId}/proposals/${txid.toUpperCase()}/0`,
      `/wallets/${walletId}/proposals/${txid}/01`,
      `/wallets/${walletId}/proposals/${txid}/0/sign`,
      '/new/again',
    ]) {
      expect(routeOf(path)).toEqual({ kind: 'unknown' })
    }
  })
})
