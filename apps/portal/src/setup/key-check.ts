import { type MiniscriptNetwork, templateKeyEnding } from '@saffron/miniscript'
import { compilePolicy } from '../engine/engine-client'
import { textOf } from '../error-text'
import type { KeySource } from '../events/wallet-events'
import { extendedKeyOf } from './key-expression'

export type FilledSlot = { label: string; key: string }

// SLIP-132 prefixes: the same key under another version, which descriptors don't take.
const slip132Pattern = /\][yzYZuvUV]pub/

// A slot's first key stays, so the engine's key rules (network, origin, no key twice) run before
// a key is posted: a key the wallet can't use would leave it unbuildable. A key already in a slot
// is named first, in words: Saffron offers a seed's same key until a wallet using it is added.
export async function checkSlotKey(
  key: string,
  source: KeySource,
  filledSlots: FilledSlot[],
  network: MiniscriptNetwork,
): Promise<void> {
  if (slip132Pattern.test(key)) {
    throw new Error(
      `Export this key as ${network === 'mainnet' ? 'an xpub' : 'a tpub'}, not a Zpub or vpub.`,
    )
  }

  await compileKeys([key], network).catch((error: unknown) => {
    throw new Error(`Couldn't add this key: ${textOf(error)}`)
  })

  const twin = filledSlots.find((slot) => extendedKeyOf(slot.key) === extendedKeyOf(key))

  if (twin) throw new Error(repeatedKeyMessage(twin.label, source))
  if (filledSlots.length === 0) return

  await compileKeys([...filledSlots.map((slot) => slot.key), key], network).catch(
    (error: unknown) => {
      throw new Error(`Couldn't add this key with the others: ${textOf(error)}`)
    },
  )
}

function repeatedKeyMessage(label: string, source: KeySource): string {
  if (source === 'saffron') {
    return `Saffron gave the key already in ${label}: it shares one key per recovery phrase. For a Ledger, choose Use a Ledger.`
  }

  return `This key is already in ${label}. Each slot needs a different key.`
}

function compileKeys(keys: string[], network: MiniscriptNetwork) {
  const placeholders = keys.map((_, position) => `@${position}${templateKeyEnding}`).join(',')

  return compilePolicy({
    text: `wsh(multi(1,${placeholders}))`,
    keys,
    context: 'wsh',
    network,
  })
}
