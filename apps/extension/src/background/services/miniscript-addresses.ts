import { type AddressChain, type BitcoinNetwork, firstOrdinalsOnly } from '@saffron/core'
import {
  type DerivedScript,
  deriveScripts,
  type MiniscriptNetwork,
  ordinalsIndex,
  paymentIndexOnChain,
  roleAt,
} from '@saffron/miniscript'
import { type MiniscriptWalletRecord, otherNetworkMessage } from '../state/wallet-state'
import { analyzeDescriptor } from './miniscript-analysis'
import { ensureMiniscriptEngine } from './miniscript-engine'
import type { WalletAddresses } from './wallet-addresses'

// The first block covers a fresh wallet's full gap window without deriving 100 scripts up front.
const initialBlockSize = 32
const blockSize = 100
const blocks = new Map<string, DerivedScript[]>()

export async function miniscriptAddresses(
  record: MiniscriptWalletRecord,
  network: BitcoinNetwork,
): Promise<WalletAddresses> {
  if (record.network !== network.name) throw new Error(otherNetworkMessage)

  const analysis = await analyzeDescriptor(record.descriptor, record.network)
  const addressAt = (chain: AddressChain, index: number) => {
    const derived = derivedAt(record.descriptor, record.network, chain, index)

    return {
      address: derived.address,
      scriptPubKey: derived.scriptPubKey,
      role: roleAt(chain, index),
      spend: {
        kind: 'script' as const,
        outputType: analysis.outputType,
        walletId: record.id,
        chain,
        index,
        path: null,
      },
    }
  }

  return {
    layout: 'lanes',
    ordinalsChain: false,
    ordinals: firstOrdinalsOnly(addressAt('receive', ordinalsIndex)),
    payment: (chain, index) => addressAt(chain, paymentIndexOnChain(chain, index)),
  }
}

export async function firstAddress(
  descriptor: string,
  network: MiniscriptNetwork,
): Promise<string> {
  const [ordinals] = await receiveAddresses(descriptor, network, [0])

  if (!ordinals) throw new Error('The engine derived no address')

  return ordinals
}

// What every cosigner compares at setup: the ordinals address and the first bitcoin address.
export async function setupAddresses(
  descriptor: string,
  network: MiniscriptNetwork,
): Promise<{ ordinals: string; payment: string }> {
  const [ordinals, payment] = await receiveAddresses(descriptor, network, [0, 1])

  if (!ordinals || !payment) throw new Error('The engine derived no addresses')

  return { ordinals, payment }
}

// For a descriptor a site sent as well as a stored one, so nothing is cached.
async function receiveAddresses(
  descriptor: string,
  network: MiniscriptNetwork,
  indexes: number[],
): Promise<string[]> {
  await ensureMiniscriptEngine()

  return deriveScripts({ descriptor, network, chain: 'receive', indexes }).map(
    (script) => script.address,
  )
}

function derivedAt(
  descriptor: string,
  network: MiniscriptNetwork,
  chain: AddressChain,
  index: number,
): DerivedScript {
  const firstBlock = index < initialBlockSize
  const length = firstBlock ? initialBlockSize : blockSize
  const start = firstBlock
    ? 0
    : initialBlockSize + Math.floor((index - initialBlockSize) / blockSize) * blockSize
  const key = `${network}:${descriptor}:${chain}:${start}`
  let block = blocks.get(key)

  if (!block) {
    block = deriveScripts({
      descriptor,
      network,
      chain,
      indexes: Array.from({ length }, (_, offset) => start + offset),
    })
    blocks.set(key, block)
  }

  const derived = block[index - start]

  if (!derived) throw new Error(`No address at ${chain} index ${index}`)

  return derived
}
