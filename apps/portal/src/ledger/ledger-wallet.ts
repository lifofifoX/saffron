import { miniscriptAccountPath, networks } from '@saffron/core'
import { type LedgerSession, showsSameScript, type WalletPolicy } from '@saffron/ledger'
import type { SpendPath, WalletAnalysis } from '@saffron/miniscript'
import { hex } from '@scure/base'
import { keyOriginOf } from '../setup/key-expression'
import {
  alreadySignedMessage,
  notOnPathMessage,
  notThisKeyMessage,
  notThisWalletMessage,
} from './ledger-errors'
import { ledgerWalletName } from './ledger-names'
import { withLedgerSignatures } from './ledger-signatures'
import { savedRegistration, saveRegistration } from './registrations'

export type RegisteredWallet = { policy: WalletPolicy; hmac: Buffer }

// A BIP87 account key with its origin, as a key slot takes it.
export async function ledgerKey({ client, network }: LedgerSession, account: number) {
  const path = miniscriptAccountPath(networks[network], account)
  const fingerprint = await client.getMasterFingerprint()
  const extendedKey = await client.getExtendedPubkey(path, false)

  return `[${fingerprint}${path.slice(1)}]${extendedKey}`
}

// The device shows the wallet's name, template and keys, and signs only for a policy it registered.
// A registration this browser kept is used again.
export async function registeredWallet(
  session: LedgerSession,
  walletName: string,
  analysis: WalletAnalysis,
): Promise<RegisteredWallet> {
  const { client, library } = session
  const { template, keys } = analysis.walletPolicy
  const policy = new library.WalletPolicy(ledgerWalletName(walletName), template, keys)
  const fingerprint = await client.getMasterFingerprint()
  const policyId = hex.encode(policy.getId())

  if (!analysis.keys.some((key) => key.fingerprint === fingerprint)) {
    throw new Error(notThisWalletMessage)
  }

  const saved = savedRegistration(fingerprint, policyId)

  // The libraries need Buffer, which the session set up before it opened.
  if (saved) return { policy, hmac: Buffer.from(saved, 'hex') }

  const [, hmac] = await client.registerWallet(policy)

  saveRegistration(fingerprint, policyId, hmac.toString('hex'))

  return { policy, hmac }
}

// Shows address 0 on the device and checks it pays the script this wallet's address 0 pays.
export async function showAddressZero(
  { client, network }: LedgerSession,
  { policy, hmac }: RegisteredWallet,
  addressZero: string,
): Promise<void> {
  const shown = await client.getWalletAddress(policy, hmac, 0, 0, true)
  if (!showsSameScript(shown, addressZero, network)) {
    throw new Error(
      `The Ledger shows ${shown} as address 0, but this wallet's address 0 is ${addressZero}. Don't use this wallet.`,
    )
  }
}

// Only signatures from the path's keys count, so the device isn't asked when none of its keys is on
// the path, or when each of them has signed already.
export async function checkLedgerCanSign(
  { client }: LedgerSession,
  analysis: WalletAnalysis,
  path: SpendPath,
  signedKeys: readonly number[],
): Promise<void> {
  const fingerprint = await client.getMasterFingerprint()
  const own = path.signers
    .flatMap((group) => group.keys)
    .filter((position) => analysis.keys[position]?.fingerprint === fingerprint)

  if (own.length === 0) throw new Error(notOnPathMessage)
  if (own.every((position) => signedKeys.includes(position))) {
    throw new Error(alreadySignedMessage)
  }
}

// The device shows every output but the change, which it recognizes by its key origins, and the
// fee.
export async function signOnLedger(
  { client }: LedgerSession,
  { policy, hmac }: RegisteredWallet,
  psbtBase64: string,
): Promise<Uint8Array> {
  const signed = await client.signPsbt(psbtBase64, policy, hmac)

  return withLedgerSignatures(
    psbtBase64,
    signed.map(([inputIndex, partial]) => ({
      inputIndex,
      publicKey: new Uint8Array(partial.pubkey),
      signature: new Uint8Array(partial.signature),
      leafHash: partial.tapleafHash ? new Uint8Array(partial.tapleafHash) : null,
    })),
  )
}

// A legacy signed message by the key itself, at its origin, once the device shows it holds it.
export async function signWithLedgerKey(
  { client }: LedgerSession,
  key: string,
  message: string,
): Promise<string> {
  const { fingerprint, path } = keyOriginOf(key)

  if ((await client.getMasterFingerprint()) !== fingerprint) throw new Error(notThisKeyMessage)

  return client.signMessage(Buffer.from(message, 'utf8'), path)
}
