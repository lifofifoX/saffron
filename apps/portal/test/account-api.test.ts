import { redirectMessage } from '@saffron/chain'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readWalletList } from '../src/account/account-api'
import { saffronSession } from './session-fixture'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('account API calls', () => {
  it('asks for no HTTP cache and follows no redirects', async () => {
    const fetches = vi.fn(async () => Response.json({ version: 0, body: null }))

    vi.stubGlobal('location', { origin: 'https://portal.saffron.money' })
    vi.stubGlobal('fetch', fetches)

    expect(await readWalletList(saffronSession)).toEqual({ version: 0, body: null })
    expect(fetches).toHaveBeenCalledWith(
      `https://portal.saffron.money/accounts/${saffronSession.account}/wallets`,
      expect.objectContaining({
        method: 'GET',
        cache: 'no-store',
        redirect: 'manual',
      }),
    )
  })

  it('refuses a redirect from the relay', async () => {
    vi.stubGlobal('location', { origin: 'https://portal.saffron.money' })
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(null, { status: 302, headers: { Location: 'https://other.example' } }),
      ),
    )

    await expect(readWalletList(saffronSession)).rejects.toThrow(redirectMessage)
  })
})
