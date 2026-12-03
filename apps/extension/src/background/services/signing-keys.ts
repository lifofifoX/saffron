import { chainIndex, mnemonicToSeed, privateKeysAt, type WalletUtxo } from '@saffron/core'
import type { PsbtInput, SpendPath, WalletAnalysis } from '@saffron/miniscript'
import { hex } from '@scure/base'
import { loadWalletSecret } from '../state/state-store'
import type { MiniscriptWalletRecord, WalletRecord, WalletSecret } from '../state/wallet-state'
import { walletSecretMismatchMessage } from './seed-access'
import type { WalletAddress } from './wallet-addresses'

// The private key of each of these single-key coins, by its public key. The caller wipes them.
export async function coinKeys(
  record: WalletRecord,
  coins: readonly WalletUtxo[],
): Promise<Map<string, Uint8Array>> {
  const secret = await loadWalletSecret(record.id)

  if (secret.kind === 'private-key') {
    if (record.kind !== 'private-key') throw new Error(walletSecretMismatchMessage)

    return new Map([[record.publicKey, hex.decode(secret.privateKeyHex)]])
  }

  const spends = coins.map(({ spend }) => {
    if (spend.kind === 'script') throw new Error('Miniscript coins are signed with their path')

    return spend
  })
  const paths = spends.map(({ path }) => {
    if (!path) throw new Error('A transaction input has no key path in this wallet')

    return path
  })
  const keysByPath = await keysAt(secret, paths)

  return new Map(
    spends.map((spend, inputIndex) => {
      const privateKey = keysByPath.get(paths[inputIndex] as string)

      if (!privateKey) throw new Error(`No key for input ${inputIndex}`)

      return [spend.publicKey, privateKey]
    }),
  )
}

// For each input, the parent seed's keys among the path's signers at that input's address, by
// their positions in the wallet.
export async function miniscriptSigningKeys(
  record: MiniscriptWalletRecord,
  analysis: WalletAnalysis,
  path: SpendPath,
  inputs: readonly PsbtInput[],
): Promise<Map<number, Uint8Array>[]> {
  const secret = await loadWalletSecret(record.parentWalletId)
  const positions = path.signers
    .flatMap((group) => group.keys)
    .filter((position) => record.localKeys.includes(position))
  const origins = positions.map((position) => {
    const originPath = analysis.keys[position]?.originPath

    if (!originPath) throw new Error(`Key @${position} has no origin`)

    return `m/${originPath}`
  })
  const pathsByInput = inputs.map((input) =>
    origins.map((origin) => `${origin}/${chainIndex(input.chain)}/${input.index}`),
  )
  const keysByPath = await keysAt(secret, pathsByInput.flat())

  try {
    return pathsByInput.map(
      (paths) =>
        new Map(
          paths.map((keyPath, at) => {
            const privateKey = keysByPath.get(keyPath)

            if (!privateKey) throw new Error(`No key at ${keyPath}`)

            return [positions[at] as number, privateKey]
          }),
        ),
    )
  } catch (error) {
    wipeKeys(keysByPath)
    throw error
  }
}

// The private key of one of the wallet's single-key addresses. The caller wipes it.
export async function addressKey(
  record: WalletRecord,
  address: WalletAddress,
): Promise<Uint8Array> {
  const { spend } = address

  if (spend.kind !== 'key') throw new Error('This address has no single key')

  const secret = await loadWalletSecret(record.id)

  if (secret.kind === 'private-key') {
    if (record.kind !== 'private-key') throw new Error(walletSecretMismatchMessage)

    return hex.decode(secret.privateKeyHex)
  }

  if (!spend.path) throw new Error('This address has no key path in this wallet')

  const keys = await keysAt(secret, [spend.path])
  const privateKey = keys.get(spend.path)

  if (!privateKey) throw new Error(`No key at ${spend.path}`)

  return privateKey
}

export function wipeKeys<Key>(privateKeys: Map<Key, Uint8Array>): void {
  for (const privateKey of privateKeys.values()) privateKey.fill(0)

  privateKeys.clear()
}

async function keysAt(secret: WalletSecret, paths: string[]): Promise<Map<string, Uint8Array>> {
  if (secret.kind !== 'mnemonic') throw new Error(walletSecretMismatchMessage)

  const seed = await mnemonicToSeed(secret.mnemonic, secret.passphrase)

  try {
    return privateKeysAt(seed, paths)
  } finally {
    seed.fill(0)
  }
}
