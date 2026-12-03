import { chainIndex, extendedKeyPublicKey, networks, verifyLegacyMessage } from '@saffron/core'
import { receiveAndChangeEnding, templateKeyEnding } from './layout'
import { refusePrivateKeys } from './private-keys'
import type { MiniscriptNetwork, WalletAnalysis } from './types'
import { fileSafe } from './wallet-name'

// BIP129 (BSMS) records, unencrypted: the wallet's descriptor record, and the key records
// signers export.

const bsmsVersion = 'BSMS 1.0'
const noEncryption = '00'
const pathRestrictions = `/${chainIndex('receive')}/*,/${chainIndex('change')}/*`
const maximumDescriptionLength = 80

export const keyRecordShapeMessage =
  'A BSMS key record has five lines: BSMS 1.0, the token, the key, a description and the signature.'
export const encryptedKeyRecordMessage =
  'This key record is encrypted. Export it again without encryption (token 00).'
export const keyRecordKeyMessage =
  "The key record's key needs its origin, [fingerprint/path], and an extended public key for this network."
export const keyRecordSignatureMessage = "The key record's signature doesn't match its key."

export type BsmsFile = { fileName: string; contents: string }

export type KeyRecord = { key: string; description: string }

// The wallet with /** for each key's last two steps, those steps as path restrictions, and the
// first receive address, which every member compares with their own.
export function bsmsDescriptorRecord({
  name,
  analysis,
  firstAddress,
}: {
  name: string
  analysis: Pick<WalletAnalysis, 'descriptor' | 'checksum'>
  firstAddress: string
}): BsmsFile {
  const [descriptor = ''] = analysis.descriptor.split('#')

  if (!descriptor.includes(receiveAndChangeEnding)) {
    throw new Error(`The wallet's keys don't end in ${receiveAndChangeEnding}`)
  }

  return {
    fileName: `saffron-${fileSafe(name)}-${analysis.checksum}.bsms`,
    contents: [
      bsmsVersion,
      descriptor.replaceAll(receiveAndChangeEnding, templateKeyEnding),
      pathRestrictions,
      firstAddress,
    ].join('\n'),
  }
}

export function isKeyRecord(text: string): boolean {
  return text.trimStart().startsWith('BSMS ')
}

// The key, [fingerprint/origin]xpub, once its own private key is shown to have signed the first
// four lines.
export function readKeyRecord(text: string, network: MiniscriptNetwork): KeyRecord {
  refusePrivateKeys(text)

  const lines = text.trim().split(/\r?\n/)
  const [version, token, key = '', description = '', signature = ''] = lines

  if (lines.length !== 5 || version !== bsmsVersion) throw new Error(keyRecordShapeMessage)
  if (token !== noEncryption) throw new Error(encryptedKeyRecordMessage)
  if (description.length > maximumDescriptionLength) {
    throw new Error(
      `The key record's description is longer than ${maximumDescriptionLength} characters.`,
    )
  }

  const signed = lines.slice(0, 4).join('\n')

  if (!verifyLegacyMessage(signed, signature, publicKeyOf(key, network))) {
    throw new Error(keyRecordSignatureMessage)
  }

  return { key, description }
}

function publicKeyOf(key: string, network: MiniscriptNetwork): Uint8Array {
  const originEnd = key.indexOf(']')

  if (!key.startsWith('[') || originEnd === -1) throw new Error(keyRecordKeyMessage)

  try {
    return extendedKeyPublicKey(key.slice(originEnd + 1), networks[network])
  } catch {
    throw new Error(keyRecordKeyMessage)
  }
}
