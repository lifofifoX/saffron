import { base64, hex } from '@scure/base'
import { describe, expect, it } from 'vitest'
import {
  extendedKeyPublicKey,
  legacySignatureOnlyMessage,
  networks,
  parsePrivateKey,
  signLegacyMessage,
  verifyLegacyMessage,
} from '../src'

// BIP129's unencrypted test vectors: each key record's signature covers its first four lines.
const publicKeyRecord = [
  'BSMS 1.0',
  '00',
  "[59865f44/48'/0'/0'/2']026d15412460ba0d881c21837bb999233896085a9ed4e5445bd637c10e579768ba",
  'Signer 1 key',
].join('\n')
const publicKeySignature =
  'H6DXgqkCb353BDPkzppMFpOcdJZlpur0WRetQhIBqSn6DFzoQWBtm+ibP5wERDRNi0bxxev9B+FIvyQWq0s6im4='
const xpub =
  'xpub6FL8FhxNNUVnG64YurPd16AfGyvFLhh7S2uSsDqR3Qfcm6o9jtcMYwh6DvmcBF9qozxNQmTCVvWtxLpKTnhVLN3Pgnu2D3pAoXYFgVyd8Yz'
const xpubRecord = ['BSMS 1.0', '00', `[1cf0bf7e/48'/0'/0'/2']${xpub}`, 'Signer 1 key'].join('\n')
const xpubSignature =
  'IB7v+qi1b+Xrwm/3bF+Rjl8QbIJ/FMQ40kUsOOQo1SqUWn5QlFWbBD8BKPRetfo1L1N7DmYjVscZNsmMrqRJGWw='

describe('verifyLegacyMessage', () => {
  it("accepts BIP129's signed key records", () => {
    const publicKey = hex.decode(
      '026d15412460ba0d881c21837bb999233896085a9ed4e5445bd637c10e579768ba',
    )

    expect(verifyLegacyMessage(publicKeyRecord, publicKeySignature, publicKey)).toBe(true)
    expect(
      verifyLegacyMessage(xpubRecord, xpubSignature, extendedKeyPublicKey(xpub, networks.mainnet)),
    ).toBe(true)
  })

  it('refuses another message, another key, or a signature in another format', () => {
    const publicKey = extendedKeyPublicKey(xpub, networks.mainnet)

    expect(verifyLegacyMessage(`${xpubRecord}\n`, xpubSignature, publicKey)).toBe(false)
    expect(verifyLegacyMessage(publicKeyRecord, publicKeySignature, publicKey)).toBe(false)
    expect(() => verifyLegacyMessage(xpubRecord, 'AAAA', publicKey)).toThrow(
      legacySignatureOnlyMessage,
    )
    expect(() => verifyLegacyMessage(xpubRecord, '!not base64!', publicKey)).toThrow(
      legacySignatureOnlyMessage,
    )
  })

  it('reads keys only in the network’s versions', () => {
    expect(() => extendedKeyPublicKey(xpub, networks.regtest)).toThrow()
  })
})

describe('signLegacyMessage', () => {
  // Bitcoin Core's test/functional/rpc_signmessagewithprivkey.py
  const coreKey = parsePrivateKey('cUeKHd5orzT3mz8P9pxyREHfsWtVfgsfDjiZZBcjUBAaGk1BTj7N')
  const coreMessage = 'This is just a test message'
  const coreSignature =
    'INbVnW4e6PeRmsv2Qgu8NuopvrVjkcxob+sX8OcZG0SALhWybUjzMLPdAsXI46YZGb0KQTRii+wWIQzRpG/U+S0='

  it("writes Bitcoin Core's signmessage signature", () => {
    expect(signLegacyMessage(coreMessage, coreKey.privateKey)).toBe(coreSignature)
  })

  it('round-trips with verifyLegacyMessage, marked for a compressed key', () => {
    for (const message of ['', coreMessage, 'x'.repeat(300)]) {
      const signature = signLegacyMessage(message, coreKey.privateKey)
      const header = base64.decode(signature)[0] ?? 0

      expect(header).toBeGreaterThanOrEqual(31)
      expect(header).toBeLessThanOrEqual(34)
      expect(verifyLegacyMessage(message, signature, coreKey.publicKey)).toBe(true)
      expect(verifyLegacyMessage(`${message}!`, signature, coreKey.publicKey)).toBe(false)
    }
  })
})
