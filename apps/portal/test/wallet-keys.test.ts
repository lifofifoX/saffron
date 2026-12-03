import { base64urlnopad } from '@scure/base'
import { describe, expect, it } from 'vitest'
import {
  isWalletSecret,
  newWalletSecret,
  open,
  seal,
  walletIdOf,
  walletKeys,
} from '../src/events/wallet-keys'

describe('wallet keys', () => {
  it('derives the same wallet ID and keys from the same secret, and nothing from the secret itself', async () => {
    const secret = newWalletSecret()
    const first = await walletKeys(secret)
    const second = await walletKeys(secret)

    expect(isWalletSecret(secret)).toBe(true)
    expect(first.walletId).toBe(second.walletId)
    expect(first.token).toBe(second.token)
    expect(first.walletId).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(first.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect([first.walletId, first.token]).not.toContain(secret)
    expect((await walletKeys(newWalletSecret())).walletId).not.toBe(first.walletId)
  })

  it('takes only text that decodes to a secret', () => {
    const secret = base64urlnopad.encode(new Uint8Array(32).fill(7))

    expect(secret.at(-1)).toBe('c')
    expect(isWalletSecret(secret)).toBe(true)
    expect(isWalletSecret(`${secret.slice(0, 42)}d`)).toBe(false) // a padding bit set
    expect(isWalletSecret(secret.slice(1))).toBe(false)
    expect(isWalletSecret(`${secret.slice(1)}=`)).toBe(false)
  })

  it('finds the wallet ID at once, the same one HKDF gives under its label', async () => {
    const secret = newWalletSecret()
    const material = await crypto.subtle.importKey(
      'raw',
      new Uint8Array(base64urlnopad.decode(secret)),
      'HKDF',
      false,
      ['deriveBits'],
    )
    const info = new TextEncoder().encode('saffron wallet id')
    const bits = await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info },
      material,
      128,
    )

    expect(walletIdOf(secret)).toBe(base64urlnopad.encode(new Uint8Array(bits)))
    expect((await walletKeys(secret)).walletId).toBe(walletIdOf(secret))
  })

  it('seals events only members of the same wallet can open', async () => {
    const keys = await walletKeys(newWalletSecret())
    const body = await seal(keys, { kind: 'key', slot: 0 })

    expect(body).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(await open(keys, body)).toEqual({ kind: 'key', slot: 0 })
    await expect(open(await walletKeys(newWalletSecret()), body)).rejects.toThrow()
    expect(await seal(keys, { kind: 'key', slot: 0 })).not.toBe(body)
  })
})
