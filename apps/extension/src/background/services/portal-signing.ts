import {
  accountId,
  type BitcoinNetwork,
  keyExpressionAt,
  masterFingerprint,
  miniscriptAccountOf,
  portalKeys,
  privateKeysAt,
  signLegacyMessage,
  signSignIn,
} from '@saffron/core'
import { keyOriginOf, normalizedKey } from '@saffron/miniscript'
import type { PortalWallet } from '@saffron/provider'
import { base64urlnopad, hex } from '@scure/base'
import { portalOf, samePortal } from '../../config/portal'
import type { SignInSeed } from '../../shared/approval-types'
import { loadWalletState } from '../state/state-store'
import type {
  MiniscriptWalletRecord,
  MnemonicWalletRecord,
  WalletRecord,
} from '../state/wallet-state'
import { recordBackup } from './backup'
import { mnemonicWallets, mnemonicWalletsByActive } from './miniscript-wallets'
import { withSeed } from './seed-access'
import { ensureSeedFingerprints } from './wallets'

export type PortalSignIn = {
  account: string
  signature: string
  listKey: string
  fingerprint: string
  wallets: PortalWallet[]
}

// A key a member proves, as the portal keeps it: [fingerprint/87'/c'/n']xpub.
export type ProvableKey = { key: string; fingerprint: string; originPath: string }

export const noSeedMessage = 'Add a recovery phrase wallet to Saffron first.'
export const keyNotHeldMessage = "None of Saffron's recovery phrases holds this key."
export const noMiniscriptWalletMessage = 'Saffron has no such miniscript wallet.'
export const walletElsewhereMessage = 'This wallet is at another portal.'

// The recovery phrases that can sign in, the active wallet's own first, each with its master
// fingerprint and the names of the miniscript wallets the portal sees when it signs in.
export async function signInSeeds(origin: string): Promise<SignInSeed[]> {
  const state = await ensureSeedFingerprints(await loadWalletState())

  return mnemonicWalletsByActive(state).map((seed) => ({
    walletId: seed.id,
    name: seed.name,
    ...(seed.fingerprint && { fingerprint: seed.fingerprint }),
    miniscriptWallets: miniscriptWalletsOf(state.wallets, seed.id, origin).map(({ id, name }) => ({
      walletId: id,
      name,
    })),
  }))
}

export async function signInToPortal(
  walletId: string,
  origin: string,
  text: string,
): Promise<PortalSignIn> {
  const state = await loadWalletState()
  const wallets: PortalWallet[] = await Promise.all(
    miniscriptWalletsOf(state.wallets, walletId, origin).map(async (wallet) => ({
      walletId: wallet.id,
      name: wallet.name,
      network: wallet.network,
      inviteLink: wallet.inviteLink ?? null,
      // The portal holds each link to the wallet Saffron keeps it for.
      backup: wallet.inviteLink ? await recordBackup(wallet) : null,
    })),
  )

  return withSeed(walletId, (seed) => {
    const keys = portalKeys(seed, origin)

    try {
      return {
        account: accountId({ kind: 'saffron', publicKey: hex.encode(keys.publicKey) }),
        signature: signSignIn(text, keys.privateKey),
        listKey: base64urlnopad.encode(keys.listKey),
        fingerprint: masterFingerprint(seed),
        wallets,
      }
    } finally {
      keys.privateKey.fill(0)
      keys.listKey.fill(0)
    }
  })
}

// Only a BIP87 key on this network, as Saffron offers them: what a site names is checked before
// any seed derives, so a page can't test whether Saffron holds a key it saw elsewhere.
export function provableKey(key: string, network: BitcoinNetwork): ProvableKey | null {
  if (normalizedKey(key) !== key) return null

  const { fingerprint, path: originPath } = keyOriginOf(key)

  if (miniscriptAccountOf(originPath, network) === null) return null

  return { key, fingerprint, originPath }
}

export async function seedHolding(
  key: ProvableKey,
  network: BitcoinNetwork,
): Promise<MnemonicWalletRecord | null> {
  for (const seed of await mnemonicWallets()) {
    if (seed.fingerprint && seed.fingerprint !== key.fingerprint) continue

    const holds = await withSeed(seed.id, (secret) => holdsKey(secret, key, network))

    if (holds) return seed
  }

  return null
}

export async function proveKey(
  walletId: string,
  key: ProvableKey,
  network: BitcoinNetwork,
  statement: string,
): Promise<string> {
  return withSeed(walletId, (seed) => {
    if (!holdsKey(seed, key, network)) throw new Error(keyNotHeldMessage)

    const privateKey = privateKeysAt(seed, [key.originPath]).get(key.originPath)

    if (!privateKey) throw new Error(keyNotHeldMessage)

    try {
      return signLegacyMessage(statement, privateKey)
    } finally {
      privateKey.fill(0)
    }
  })
}

function holdsKey(seed: Uint8Array, key: ProvableKey, network: BitcoinNetwork): boolean {
  if (masterFingerprint(seed) !== key.fingerprint) return false

  return keyExpressionAt(seed, key.originPath, network) === key.key
}

// A portal sees the miniscript wallets whose invite link is its own, and those with none yet.
export function portalSees(wallet: MiniscriptWalletRecord, origin: string): boolean {
  return !wallet.inviteLink || samePortal(portalOf(wallet.inviteLink), origin)
}

// The miniscript wallet a portal sets up or opens, which must be one it sees.
export async function walletForPortal(
  walletId: string,
  origin: string,
): Promise<MiniscriptWalletRecord> {
  const wallet = (await loadWalletState()).wallets.find((candidate) => candidate.id === walletId)

  if (wallet?.kind !== 'miniscript') throw new Error(noMiniscriptWalletMessage)
  if (!portalSees(wallet, origin)) throw new Error(walletElsewhereMessage)

  return wallet
}

function miniscriptWalletsOf(
  wallets: readonly WalletRecord[],
  seedId: string,
  origin: string,
): MiniscriptWalletRecord[] {
  return wallets.filter(
    (wallet): wallet is MiniscriptWalletRecord =>
      wallet.kind === 'miniscript' &&
      wallet.parentWalletId === seedId &&
      portalSees(wallet, origin),
  )
}
