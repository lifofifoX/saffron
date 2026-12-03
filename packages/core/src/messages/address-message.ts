import { secp256k1 } from '@noble/curves/secp256k1.js'
import { p2pkh } from '@scure/btc-signer'
import { equalBytes } from '@scure/btc-signer/utils.js'
import { type OutputType, parseAddress } from '../addresses/parse'
import { scriptOutput } from '../addresses/script-output'
import type { BitcoinNetwork } from '../networks'
import { verifyBip322Simple } from './bip322'
import { isLegacySignature, recoverLegacySigner } from './legacy-message'

export type AddressMessage = {
  message: string
  signature: string
  address: string
  network: BitcoinNetwork
}

export const legacyTaprootMessage =
  "A legacy signature can't prove a Taproot address. Sign the message as BIP322 instead."

// BIP137's headers by the address they stand for. Some wallets write the compressed key's P2PKH
// header for SegWit addresses too.
const uncompressedHeaders = [27, 30]
const compressedHeaders = [31, 34]
const nestedSegwitHeaders = [35, 38]
const nativeSegwitHeaders = [39, 42]

// Whether the address signed the message: a legacy signature (BIP137) for P2PKH, P2SH-P2WPKH and
// P2WPKH addresses, or a BIP322 simple one for Taproot and P2WPKH.
export function verifyMessageForAddress({
  message,
  signature,
  address,
  network,
}: AddressMessage): boolean {
  const { scriptPubKey, outputType } = parseAddress(address, network)

  if (!isLegacySignature(signature)) {
    return verifyBip322Simple({ message, address, signature, network })
  }

  if (outputType === 'p2tr') throw new Error(legacyTaprootMessage)

  const signer = recoverLegacySigner(message, signature)

  if (!signer) return false

  return signerScripts(signer.publicKey, signer.header, outputType, network).some((script) =>
    equalBytes(script, scriptPubKey),
  )
}

function signerScripts(
  publicKey: Uint8Array,
  header: number,
  outputType: OutputType,
  network: BitcoinNetwork,
): Uint8Array[] {
  const point = secp256k1.Point.fromBytes(publicKey)
  const compressed = point.toBytes(true)

  if (within(header, uncompressedHeaders)) {
    return outputType === 'p2pkh' ? [p2pkh(point.toBytes(false), network.addressFormat).script] : []
  }

  if (within(header, nestedSegwitHeaders)) {
    return [scriptOutput(compressed, 'p2sh-p2wpkh', network).script]
  }

  if (within(header, nativeSegwitHeaders)) {
    return [scriptOutput(compressed, 'p2wpkh', network).script]
  }

  if (!within(header, compressedHeaders)) return []

  return (['p2pkh', 'p2sh-p2wpkh', 'p2wpkh'] as const).map(
    (scriptType) => scriptOutput(compressed, scriptType, network).script,
  )
}

function within(header: number, [first, last]: number[]): boolean {
  return header >= (first ?? 0) && header <= (last ?? -1)
}
