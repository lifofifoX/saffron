import { type AddressChain, gapLimit, networks } from '@saffron/core'
import { vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { chooseOrdinalsAddress } from '../src/background/services/receive'
import { prepareBitcoinSend } from '../src/background/services/send'
import { createVault, lock } from '../src/background/services/session'
import { syncActiveWallet } from '../src/background/services/sync'
import { walletAddresses } from '../src/background/services/wallet-addresses'
import { addMnemonicWallet, requireActiveWallet } from '../src/background/services/wallets'
import { loadWalletState } from '../src/background/state/state-store'
import { type AccountState, accountStateFor } from '../src/background/state/wallet-state'
import type { ReceiveAddresses, ReceiveAnswer } from '../src/shared/wallet-types'
import { externalAddress, type FakeChain, installFakeChain } from './fake-chain'

export const mnemonic =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

export const vaultPassword = 'correct horse battery'

// Vitest's builds run regtest. A test of what only mainnet does runs as the dev server's build,
// which runs mainnet, until the test ends.
export function asMainnetBuild(): void {
  vi.stubEnv('MODE', 'development')
}

export async function startWallet(): Promise<FakeChain> {
  await lock()
  fakeBrowser.reset()

  const chain = installFakeChain()

  await createVault(vaultPassword)
  await addMnemonicWallet({ name: '', mnemonic, passphrase: '' })

  return chain
}

// Chrome empties session storage when it quits, and Saffron starts locked.
export async function restartBrowser(): Promise<void> {
  await lock()
  await fakeBrowser.storage.session.clear()
}

// Chrome stops an idle service worker, and the next event loads every module again, with storage
// as it was. Only the modules imported from here on are the new worker's.
export function restartServiceWorker(): Promise<typeof import('../src/background/services/sync')> {
  vi.resetModules()

  return import('../src/background/services/sync')
}

export async function ordinalsAddress(index = 0): Promise<string> {
  return (await walletAddresses(await requireActiveWallet(), networks.regtest)).ordinals(index)
    .address
}

export async function selectHighPrimary(chain: FakeChain) {
  const anchor = await ordinalsAddress(gapLimit - 1)
  const primary = await ordinalsAddress(gapLimit)
  const bridge = chain.fund(anchor, 10_000n)
  chain.fund(primary, 10_000n)
  await syncActiveWallet()
  await chooseOrdinalsAddress({ index: gapLimit })

  return { anchor, primary, anchorTxid: bridge.split(':')[0] ?? '' }
}

export async function paymentAddress(chain: AddressChain, index: number): Promise<string> {
  return (await walletAddresses(await requireActiveWallet(), networks.regtest)).payment(
    chain,
    index,
  ).address
}

export async function activeAccountState(): Promise<AccountState> {
  return accountStateFor(await loadWalletState(), (await requireActiveWallet()).id, 'regtest')
}

export async function syncedAddresses(answer: Promise<ReceiveAnswer>): Promise<ReceiveAddresses> {
  const addresses = await answer

  if (!addresses) throw new Error('The wallet has not synced yet')

  return addresses
}

export function send(amount: string, pathIndex: number | null = null, preimages: string[] = []) {
  return prepareBitcoinSend({
    recipient: externalAddress,
    amount,
    feeRate: 1,
    pathIndex,
    preimages,
    coins: null,
  })
}

export function changeAddressOf(preview: { outputs: { address: string; kind: string }[] }) {
  return preview.outputs.find((output) => output.kind === 'change')?.address
}
