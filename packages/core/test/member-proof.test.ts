import { describe, expect, it } from 'vitest'
import {
  extendedPublicKeyAt,
  memberStatement,
  mnemonicToSeed,
  networks,
  parseMemberStatement,
  privateKeysAt,
  signLegacyMessage,
  verifyMemberProof,
  withKeyVersions,
} from '../src'

const statement = {
  portal: 'https://portal.example',
  walletId: 'AAAAAAAAAAAAAAAAAAAAAA',
  author: 'BBBBBBBBBBBBBBBBBBBBBB',
  slot: 2,
}

describe('member statement', () => {
  it('reads back exactly what it writes', () => {
    const text = memberStatement(statement)

    expect(parseMemberStatement(text)).toEqual(statement)
    expect(parseMemberStatement(text.replace('Slot: 2', 'Slot: 02'))).toBeNull()
    expect(parseMemberStatement(text.replace('Slot: 2', 'Slot: -1'))).toBeNull()
    expect(parseMemberStatement(text.replace('Wallet: AAAA', 'Wallet: AAA'))).toBeNull()
    expect(parseMemberStatement(text.replace('Portal: https://portal.example', 'Portal: '))).toBe(
      null,
    )
    expect(parseMemberStatement(`${text}\n`)).toBeNull()
  })

  it('names the portal, and reads no statement that leaves it out', () => {
    const text = memberStatement(statement)

    expect(text.split('\n')).toContain('Portal: https://portal.example')
    expect(parseMemberStatement(text.replace('Portal: https://portal.example\n', ''))).toBeNull()
  })

  it("is proven only by the key's own account key, over this statement", async () => {
    const seed = await mnemonicToSeed(`${'zoo '.repeat(11)}wrong`, '')
    const path = "m/87'/1'/0'"
    const { regtest, mainnet } = networks
    const extendedKey = withKeyVersions(
      extendedPublicKeyAt(seed, path),
      mainnet.extendedKeyVersions,
      regtest.extendedKeyVersions,
    )
    const [accountKey] = privateKeysAt(seed, [path]).values()
    const [otherKey] = privateKeysAt(seed, ["m/87'/1'/1'"]).values()
    const signature = signLegacyMessage(memberStatement(statement), accountKey as Uint8Array)

    expect(verifyMemberProof(statement, signature, extendedKey, regtest)).toBe(true)
    expect(verifyMemberProof({ ...statement, slot: 1 }, signature, extendedKey, regtest)).toBe(
      false,
    )
    expect(
      verifyMemberProof(
        { ...statement, portal: 'https://other.example' },
        signature,
        extendedKey,
        regtest,
      ),
    ).toBe(false)
    expect(
      verifyMemberProof(
        statement,
        signLegacyMessage(memberStatement(statement), otherKey as Uint8Array),
        extendedKey,
        regtest,
      ),
    ).toBe(false)
    expect(verifyMemberProof(statement, signature, extendedKey, mainnet)).toBe(false)
    expect(verifyMemberProof(statement, 'not a signature', extendedKey, regtest)).toBe(false)
  })
})
