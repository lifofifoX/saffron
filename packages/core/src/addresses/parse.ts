import { Address, OutScript } from '@scure/btc-signer'
import type { BitcoinNetwork } from '../networks'

export type OutputType = 'p2tr' | 'p2wpkh' | 'p2wsh' | 'p2sh' | 'p2pkh'

export type ParsedAddress = {
  address: string
  scriptPubKey: Uint8Array
  outputType: OutputType
}

export class InvalidAddressError extends Error {
  override name = 'InvalidAddressError'
}

type AddressCoder = ReturnType<typeof Address>
type DecodedAddress = ReturnType<AddressCoder['decode']>

const outputTypes: Partial<Record<DecodedAddress['type'], OutputType>> = {
  tr: 'p2tr',
  wpkh: 'p2wpkh',
  wsh: 'p2wsh',
  sh: 'p2sh',
  pkh: 'p2pkh',
}

export function parseAddress(address: string, network: BitcoinNetwork): ParsedAddress {
  const coder = Address(network.addressFormat)
  const { decoded, scriptPubKey, outputType } = decodeValidated(coder, address.trim())

  return {
    address: coder.encode(decoded),
    scriptPubKey,
    outputType,
  }
}

// The address, or null while the text is none of the network's, as in a form still being typed.
export function addressOrNull(address: string, network: BitcoinNetwork): ParsedAddress | null {
  try {
    return parseAddress(address, network)
  } catch (error) {
    if (error instanceof InvalidAddressError) return null

    throw error
  }
}

function decodeValidated(
  coder: AddressCoder,
  address: string,
): { decoded: DecodedAddress; scriptPubKey: Uint8Array; outputType: OutputType } {
  let decoded: DecodedAddress
  let scriptPubKey: Uint8Array

  try {
    decoded = coder.decode(address)
    // A Taproot address whose key is no point on the curve decodes, but has no script.
    scriptPubKey = OutScript.encode(decoded)
  } catch (error) {
    throw new InvalidAddressError('Not a valid Bitcoin address', { cause: error })
  }

  const outputType = outputTypes[decoded.type]

  if (!outputType) throw new InvalidAddressError(`Unsupported address type: ${decoded.type}`)

  return { decoded, scriptPubKey, outputType }
}
