import { describe, expect, it } from 'vitest'
import {
  bsmsDescriptorRecord,
  encryptedKeyRecordMessage,
  isKeyRecord,
  keyRecordKeyMessage,
  keyRecordShapeMessage,
  keyRecordSignatureMessage,
  readKeyRecord,
  receiveAndChangeEnding,
} from '../src'
import { testKey } from './fixtures'
import { signedKeyRecord } from './key-records'

// BIP129's second unencrypted vector, Signer 1.
const vectorKey =
  "[1cf0bf7e/48'/0'/0'/2']xpub6FL8FhxNNUVnG64YurPd16AfGyvFLhh7S2uSsDqR3Qfcm6o9jtcMYwh6DvmcBF9qozxNQmTCVvWtxLpKTnhVLN3Pgnu2D3pAoXYFgVyd8Yz"
const vectorRecord = [
  'BSMS 1.0',
  '00',
  vectorKey,
  'Signer 1 key',
  'IB7v+qi1b+Xrwm/3bF+Rjl8QbIJ/FMQ40kUsOOQo1SqUWn5QlFWbBD8BKPRetfo1L1N7DmYjVscZNsmMrqRJGWw=',
].join('\n')

describe('BSMS key records', () => {
  it("reads BIP129's signed record", () => {
    expect(isKeyRecord(`\n${vectorRecord}`)).toBe(true)
    expect(isKeyRecord(vectorKey)).toBe(false)
    expect(readKeyRecord(`${vectorRecord}\r\n`, 'mainnet')).toEqual({
      key: vectorKey,
      description: 'Signer 1 key',
    })
  })

  it('reads a record signed by its own key on regtest', () => {
    const key = testKey(5)
    const privateKey = key.master.derive("m/87'/1'/0'").privateKey ?? new Uint8Array()
    const record = signedKeyRecord(['BSMS 1.0', '00', key.expression, 'Signer 2 key'], privateKey)

    expect(readKeyRecord(record, 'regtest')).toEqual({
      key: key.expression,
      description: 'Signer 2 key',
    })
  })

  it('refuses a changed, encrypted, malformed or foreign record', () => {
    const lines = vectorRecord.split('\n')
    const replace = (position: number, line: string) =>
      lines.map((current, index) => (index === position ? line : current)).join('\n')

    expect(() => readKeyRecord(replace(3, 'Signer 2 key'), 'mainnet')).toThrow(
      keyRecordSignatureMessage,
    )
    expect(() => readKeyRecord(replace(1, 'a54044308ceac9b7'), 'mainnet')).toThrow(
      encryptedKeyRecordMessage,
    )
    expect(() => readKeyRecord(replace(0, 'BSMS 2.0'), 'mainnet')).toThrow(keyRecordShapeMessage)
    expect(() => readKeyRecord(lines.slice(0, 4).join('\n'), 'mainnet')).toThrow(
      keyRecordShapeMessage,
    )
    expect(() =>
      readKeyRecord(replace(2, vectorKey.slice(vectorKey.indexOf(']') + 1)), 'mainnet'),
    ).toThrow(keyRecordKeyMessage)
    expect(() => readKeyRecord(vectorRecord, 'regtest')).toThrow(keyRecordKeyMessage)
  })

  it('refuses a description longer than 80 characters', () => {
    const key = testKey(5)
    const privateKey = key.master.derive("m/87'/1'/0'").privateKey ?? new Uint8Array()
    const signed = (description: string) =>
      signedKeyRecord(['BSMS 1.0', '00', key.expression, description], privateKey)

    expect(readKeyRecord(signed('d'.repeat(80)), 'regtest').description).toHaveLength(80)
    expect(() => readKeyRecord(signed('d'.repeat(81)), 'regtest')).toThrow('longer than 80')
  })
})

describe('BSMS descriptor records', () => {
  it('refuses a wallet whose keys lack the receive and change ending', () => {
    const key = testKey(5)

    expect(() =>
      bsmsDescriptorRecord({
        name: 'Family vault',
        analysis: { descriptor: `tr(${key.expression}/0/*)#abcdefgh`, checksum: 'abcdefgh' },
        firstAddress: 'bcrt1pfirst',
      }),
    ).toThrow(receiveAndChangeEnding)
  })

  it('writes the wallet as a template with receive and change, and its first address', () => {
    const key = testKey(5)
    const record = bsmsDescriptorRecord({
      name: 'Family vault',
      analysis: { descriptor: `tr(${key.expression}/<0;1>/*)#abcdefgh`, checksum: 'abcdefgh' },
      firstAddress: 'bcrt1pfirst',
    })

    expect(record).toEqual({
      fileName: 'saffron-family-vault-abcdefgh.bsms',
      contents: `BSMS 1.0\ntr(${key.expression}/**)\n/0/*,/1/*\nbcrt1pfirst`,
    })
  })
})
