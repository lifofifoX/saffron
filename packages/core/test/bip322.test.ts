import { concatBytes } from '@noble/hashes/utils.js'
import { base64, hex } from '@scure/base'
import { RawWitness, SigHash } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import {
  addressForScriptType,
  bip322AddressTypesMessage,
  bip322SimpleOnlyMessage,
  networks,
  parseAddress,
  parsePrivateKey,
  signBip322Simple,
  signBip322Witness,
  signsBip322,
  verifyBip322Simple,
} from '../src'
import { bip322MessageHash, toSignTransaction } from '../src/messages/bip322'
import vectors from './vectors/bip322-basic.json'

const network = networks.mainnet
const testKey = parsePrivateKey('L3VFeEujGtevx9w18HD1fhRbCH67Az2dpCymeRE1SoPK6XQtaN2k')
const otherKey = parsePrivateKey('KySmn2yeCukjHXnSu3M6vX7tNok4weu1FKbNEuVvm2b3ZidKhB4L')
const segwitAddress = 'bc1q9vza2e8x573nczrlzms0wvx3gsqjx7vavgkx0l'
const taprootAddress = addressForScriptType(testKey.publicKey, 'p2tr', network)

// From BIP322's generated-test-vectors.json, signed by otherKey and by
// L5XqN6ckPPsDiTbRxcsthwiWpDBfWLo4uquUEydsPt8rSMoTpqpc.
const generatedSegwit = {
  message: '2V6TUTMSH4VQ3Z7WZWKYD7DFNH',
  address: 'bc1qqthe0hz8klx90e7stf6shclhsvqd5ly96pn53v',
  signature:
    'smpAkgwRQIhALC6hdfxNy1n45d7UXSskRBdfZW0Al259E1kDMpipdYkAiAJPfZqb+WurZuf1apU5xeE6Igui9dvt5tihQLDvxlY1AEhAqbnruyo677ktQjio7XOchO3w51Dh9AbRVngha5jtNfT',
}
const generatedTaproot = {
  message: 'PURVOQ544B6HUATVBJZN5EZJUU',
  address: 'bc1pcquvhrqv0q68t4m0hfq6tpn006qrskyc7yrqnp2uyrf2emg3wynsdjyk38',
  signature:
    'smpAUB6B2Rbupzua8LTQIF06516wzl+cwKy1be8RgoiW0riyXdKwe6GTz/5Hnb37m67pJwIKCh+D5jDueG6KpvYpmu8',
}

const isSupported = (address: string) =>
  ['p2wpkh', 'p2tr'].includes(parseAddress(address, network).outputType)

const bipSignatures = vectors.simple
  .filter((vector) => isSupported(vector.address))
  .flatMap((vector) => vector.bip322_signatures.map((signature) => ({ ...vector, signature })))

function verify(message: string, address: string, signature: string): boolean {
  return verifyBip322Simple({ message, address, signature, network })
}

function sign(message: string, address: string, privateKey = testKey.privateKey): string {
  return signBip322Simple({ message, address, privateKey, network })
}

function witnessOf(signature: string): Uint8Array[] {
  return RawWitness.decode(base64.decode(signature.slice('smp'.length)))
}

function signatureOf(witness: Uint8Array[]): string {
  return `smp${base64.encode(RawWitness.encode(witness))}`
}

describe('BIP322 virtual transactions', () => {
  it.each(vectors.tx_hashes)('match the BIP for "$message"', (vector) => {
    const { scriptPubKey } = parseAddress(vector.address, network)
    const toSign = toSignTransaction(vector.message, scriptPubKey)
    const toSpendTxid = toSign.getInput(0).txid ?? new Uint8Array()

    expect(hex.encode(bip322MessageHash(vector.message))).toBe(vector.message_hash)
    expect(hex.encode(toSpendTxid)).toBe(vector.to_spend_tx_hash)
    expect(toSign.id).toBe(vector.to_sign_tx_hash)
  })
})

describe('verifyBip322Simple', () => {
  it.each(bipSignatures)('accepts the BIP’s $type signature for "$message"', (vector) => {
    expect(verify(vector.message, vector.address, vector.signature)).toBe(true)
  })

  it.each([generatedSegwit, generatedTaproot])('accepts the BIP’s generated $address', (vector) => {
    expect(verify(vector.message, vector.address, vector.signature)).toBe(true)
  })

  // Bitcoin Core's BIP322 pull request (#24058), src/test/util_tests.cpp: SIGHASH_ALL, no prefix.
  it("accepts Bitcoin Core's Taproot signature by the BIP's test key", () => {
    const signature =
      'AUHd69PrJQEv+oKTfZ8l+WROBHuy9HKrbFCJu7U1iK2iiEy1vMU5EfMtjc+VSHM7aU0SDbak5IUZRVno2P5mjSafAQ=='

    expect(taprootAddress).toBe('bc1ppv609nr0vr25u07u95waq5lucwfm6tde4nydujnu8npg4q75mr5sxq8lt3')
    expect(verify('Hello World', taprootAddress, signature)).toBe(true)
    expect(verify('Hello World - This should fail', taprootAddress, signature)).toBe(false)
  })

  it.each(
    vectors.error.filter(
      (vector) => isSupported(vector.address) && !vector.signature.startsWith('ful'),
    ),
  )('refuses the BIP’s case: $description', (vector) => {
    expect(verify(vector.message, vector.address, vector.signature)).toBe(false)
  })

  it('refuses the generated signatures for another message or signer', () => {
    const { signature: segwitSignature } = generatedSegwit
    const { signature: taprootSignature } = generatedTaproot

    expect(verify('EFGJ4AZYXDV7NDUDSUDB3NCDUC', generatedSegwit.address, segwitSignature)).toBe(
      false,
    )
    expect(
      verify(
        generatedSegwit.message,
        'bc1qgg6lpr05az2l5kz402ddz5ez7fdu25kgmd40lf',
        segwitSignature,
      ),
    ).toBe(false)
    expect(verify('56VM6YK6Y76XTBXNPITF232EPX', generatedTaproot.address, taprootSignature)).toBe(
      false,
    )
    expect(
      verify(
        generatedTaproot.message,
        'bc1pltvk000nd54v3hrrcn7lsffdra72hphpm40rhzf9hn8arqkgermq2p9029',
        taprootSignature,
      ),
    ).toBe(false)
  })

  it('refuses full and proof-of-funds signatures with a clear error', () => {
    const full = vectors.error.find((vector) => vector.signature.startsWith('ful'))

    expect(full).toBeDefined()
    expect(() => verify(full?.message ?? '', full?.address ?? '', full?.signature ?? '')).toThrow(
      bip322SimpleOnlyMessage,
    )
    expect(() => verify('', taprootAddress, 'pofcHNidP8BAA==')).toThrow(bip322SimpleOnlyMessage)
  })

  it('refuses other address types with a clear error', () => {
    const witnessScriptHash = vectors.simple.find((vector) => vector.type.startsWith('p2wsh'))
    const legacyAddress = addressForScriptType(testKey.publicKey, 'p2pkh', network)
    const nestedAddress = addressForScriptType(testKey.publicKey, 'p2sh-p2wpkh', network)
    const signature = sign('', segwitAddress)

    expect(witnessScriptHash).toBeDefined()
    expect(() =>
      verify(
        witnessScriptHash?.message ?? '',
        witnessScriptHash?.address ?? '',
        witnessScriptHash?.bip322_signatures[0] ?? '',
      ),
    ).toThrow(bip322AddressTypesMessage)
    expect(() => verify('', legacyAddress, signature)).toThrow(bip322AddressTypesMessage)
    expect(() => verify('', nestedAddress, signature)).toThrow(bip322AddressTypesMessage)
    expect([legacyAddress, nestedAddress].map((address) => signsBip322(address, network))).toEqual([
      false,
      false,
    ])
    expect(signsBip322(taprootAddress, network)).toBe(true)
  })
})

describe('signBip322Simple', () => {
  it.each(vectors.simple.filter((vector) => vector.type === 'p2wpkh'))(
    'writes the BIP’s P2WPKH signature for "$message"',
    (vector) => {
      // RFC 6979 nonces, without Bitcoin Core's grinding for a short R: the BIP's second signature.
      expect(sign(vector.message, vector.address)).toBe(vector.bip322_signatures[1])
    },
  )

  it('writes the BIP’s generated P2WPKH signature', () => {
    const { message, address, signature } = generatedSegwit

    expect(sign(message, address, otherKey.privateKey)).toBe(signature)
  })

  it.each([segwitAddress, taprootAddress])('round-trips on %s', (address) => {
    for (const message of ['', 'Hello World', 'UTF-8: öäü 测试 😄']) {
      const signature = sign(message, address)

      expect(signature.startsWith('smp')).toBe(true)
      expect(verify(message, address, signature)).toBe(true)
      expect(verify(`${message}!`, address, signature)).toBe(false)
    }
  })

  it('round-trips on regtest', () => {
    const address = addressForScriptType(testKey.publicKey, 'p2tr', networks.regtest)
    const signature = signBip322Simple({
      message: 'Hello World',
      address,
      privateKey: testKey.privateKey,
      network: networks.regtest,
    })

    expect(
      verifyBip322Simple({ message: 'Hello World', address, signature, network: networks.regtest }),
    ).toBe(true)
  })

  it('makes signatures that fail for another address of the same type', () => {
    for (const scriptType of ['p2wpkh', 'p2tr'] as const) {
      const address = addressForScriptType(testKey.publicKey, scriptType, network)
      const otherAddress = addressForScriptType(otherKey.publicKey, scriptType, network)

      expect(verify('Hello World', otherAddress, sign('Hello World', address))).toBe(false)
    }
  })

  it('reads signatures without the prefix, as BIP322 allows', () => {
    const signature = sign('Hello World', taprootAddress)

    expect(verify('Hello World', taprootAddress, signature.slice('smp'.length))).toBe(true)
  })

  it('writes the witness alone, for sites', () => {
    const request = (address: string) => ({
      message: 'Hello World',
      address,
      privateKey: testKey.privateKey,
      network,
    })

    expect(signBip322Witness(request(segwitAddress))).toBe(
      signBip322Simple(request(segwitAddress)).slice('smp'.length),
    )
    expect(verify('Hello World', taprootAddress, signBip322Witness(request(taprootAddress)))).toBe(
      true,
    )
    expect(witnessOf(`smp${signBip322Witness(request(taprootAddress))}`)).toHaveLength(1)
  })

  it('refuses the wrong sighash byte', () => {
    const [segwitSignature = new Uint8Array(), publicKey = new Uint8Array()] = witnessOf(
      sign('Hello World', segwitAddress),
    )
    const [taprootSignature = new Uint8Array()] = witnessOf(sign('Hello World', taprootAddress))
    const withSighash = (signature: Uint8Array, sighash: number) =>
      concatBytes(signature.subarray(0, -1), Uint8Array.of(sighash))

    for (const sighash of [SigHash.NONE, SigHash.SINGLE, SigHash.ALL_ANYONECANPAY]) {
      const witness = [withSighash(segwitSignature, sighash), publicKey]

      expect(verify('Hello World', segwitAddress, signatureOf(witness))).toBe(false)
    }

    for (const sighash of [SigHash.DEFAULT, SigHash.ALL, SigHash.ALL_ANYONECANPAY]) {
      const witness = [concatBytes(taprootSignature, Uint8Array.of(sighash))]

      expect(verify('Hello World', taprootAddress, signatureOf(witness))).toBe(false)
    }
  })

  it('refuses extra or missing witness items', () => {
    for (const address of [segwitAddress, taprootAddress]) {
      const witness = witnessOf(sign('Hello World', address))

      expect(verify('Hello World', address, signatureOf([...witness, new Uint8Array()]))).toBe(
        false,
      )
      expect(verify('Hello World', address, signatureOf(witness.slice(1)))).toBe(false)
    }
  })

  it('refuses malformed base64 and truncated witnesses', () => {
    const signature = sign('Hello World', segwitAddress)
    const bytes = base64.decode(signature.slice('smp'.length))

    expect(verify('Hello World', segwitAddress, 'smp!!!')).toBe(false)
    expect(verify('Hello World', segwitAddress, signature.slice(0, -2))).toBe(false)
    expect(verify('Hello World', segwitAddress, `smp${base64.encode(bytes.slice(0, -1))}`)).toBe(
      false,
    )
  })

  it('returns false for an invalid 33-byte P2WPKH witness public key', () => {
    const [segwitSignature = new Uint8Array()] = witnessOf(sign('Hello World', segwitAddress))
    const allZero = new Uint8Array(33)
    const zeroX = Uint8Array.from([0x02, ...new Array<number>(32).fill(0)])

    expect(verify('Hello World', segwitAddress, signatureOf([segwitSignature, allZero]))).toBe(
      false,
    )
    expect(verify('Hello World', segwitAddress, signatureOf([segwitSignature, zeroX]))).toBe(false)
  })

  it('refuses a key that does not sign for the address', () => {
    expect(() => sign('Hello World', segwitAddress, otherKey.privateKey)).toThrow(
      'This private key does not sign for this address',
    )
    expect(() => sign('Hello World', taprootAddress, otherKey.privateKey)).toThrow(
      'This private key does not sign for this address',
    )
  })

  it('refuses other address types with a clear error', () => {
    for (const scriptType of ['p2pkh', 'p2sh-p2wpkh'] as const) {
      const address = addressForScriptType(testKey.publicKey, scriptType, network)

      expect(() => sign('Hello World', address)).toThrow(bip322AddressTypesMessage)
    }
  })
})
