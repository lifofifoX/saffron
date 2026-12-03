import { afterEach, describe, expect, it } from 'vitest'
import { accountLabel } from '../src/account/account-label'
import { startSession, storedSession } from '../src/account/session'
import { addressSession, ledgerSession, saffronSession } from './session-fixture'

afterEach(() => {
  localStorage.clear()
})

describe('the portal account label and stored session', () => {
  it('names Saffron and Ledger accounts by source and master fingerprint, and other wallets by address', () => {
    expect(accountLabel(saffronSession)).toEqual({ source: 'Saffron', identifier: '73c5da0a' })
    expect(accountLabel(ledgerSession)).toEqual({ source: 'Ledger', identifier: '73c5da0a' })

    const address = accountLabel(addressSession)

    expect(address.source).toBeNull()
    expect(address.identifier).toMatch(/^bcrt1q.+….{6}$/)

    // Never falls back to "Saffron key" or a portal key prefix.
    expect(accountLabel({ ...saffronSession, fingerprint: null })).toEqual({
      source: 'Saffron',
      identifier: null,
    })
  })

  it('requires a valid fingerprint on Saffron sessions, keeps Ledger and address sessions, and drops damaged ones', () => {
    startSession(saffronSession)
    expect(storedSession()).toEqual(saffronSession)

    // Pre-fingerprint Saffron sessions are dropped so the user re-signs in with their fingerprint.
    const { fingerprint: _omittedSaffron, ...legacySaffron } = saffronSession
    localStorage.setItem('saffron-portal-session', JSON.stringify(legacySaffron))
    expect(storedSession()).toBeNull()
    expect(localStorage.getItem('saffron-portal-session')).toBeNull()

    localStorage.setItem(
      'saffron-portal-session',
      JSON.stringify({ ...saffronSession, fingerprint: null }),
    )
    expect(storedSession()).toBeNull()

    localStorage.setItem(
      'saffron-portal-session',
      JSON.stringify({ ...saffronSession, fingerprint: '73C5DA0A' }),
    )
    expect(storedSession()).toBeNull()

    // Ledger sessions keep their master fingerprint, and address sessions keep null.
    startSession(ledgerSession)
    expect(storedSession()).toEqual(ledgerSession)

    startSession(addressSession)
    expect(storedSession()).toEqual(addressSession)

    const { fingerprint: _omittedAddress, ...legacyAddress } = addressSession
    localStorage.setItem('saffron-portal-session', JSON.stringify(legacyAddress))
    expect(storedSession()).toEqual(addressSession)

    localStorage.setItem(
      'saffron-portal-session',
      JSON.stringify({ ...addressSession, fingerprint: '73C5DA0A' }),
    )
    expect(storedSession()).toBeNull()
  })
})
