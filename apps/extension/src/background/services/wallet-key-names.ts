import {
  keptKeyName,
  keyNameProblem,
  keyNamesFromHolders,
  type WalletAnalysis,
} from '@saffron/miniscript'
import type { ParentSeed } from '../../shared/approval-types'
import type { WalletNetwork } from '../../shared/wallet-types'
import { loadWalletState, updateWalletState } from '../state/state-store'
import type { MiniscriptWalletRecord, WalletRecord } from '../state/wallet-state'
import { analyzeDescriptor } from './miniscript-analysis'
import { seedsHolding } from './miniscript-wallets'

// The names a wallet's keys go by: those a setup, backup or the portal gave it, or else, key by
// key, the name of the Saffron wallet whose recovery phrase derives the key (checked as adding a
// wallet checks it), and none for the rest, which show as their letter. The details screen and the
// backup file both use them, so the portal shows the same names.
export async function walletKeyNames(
  record: Pick<MiniscriptWalletRecord, 'keyNames' | 'network'>,
  analysis: WalletAnalysis,
): Promise<string[]> {
  return shownWalletKeyNames(record.keyNames ?? [], analysis, record.network)
}

async function shownWalletKeyNames(
  names: readonly string[],
  analysis: WalletAnalysis,
  network: WalletNetwork,
): Promise<string[]> {
  const { parents } = await seedsHolding(analysis, network)

  return keyNamesFromParents(names, analysis, parents, await ownWalletNames())
}

// The names of Saffron's recovery phrase wallets, which keys take from the one that holds them: a
// key none of them holds can't go by one.
export async function ownWalletNames(): Promise<string[]> {
  return seedWalletNames((await loadWalletState()).wallets)
}

export function seedWalletNames(wallets: readonly WalletRecord[]): string[] {
  return wallets.flatMap((wallet) => (wallet.kind === 'mnemonic' ? [wallet.name] : []))
}

// The same, from the seeds already found to hold the wallet's keys.
export function keyNamesFromParents(
  names: readonly string[],
  analysis: WalletAnalysis,
  parents: readonly ParentSeed[],
  ownWallets: readonly string[],
): string[] {
  return keyNamesFromHolders(
    analysis,
    names,
    (position) => parents.find((parent) => parent.localKeys.includes(position))?.name ?? null,
    ownWallets,
  )
}

export const namedInPortalMessage =
  'This wallet is at a portal now, where its cosigners name its keys. Rename the key there.'

// Names a key of a wallet in Saffron alone. A wallet at a portal takes its names from there, which
// Save to Saffron brings back, so a rename here would only set the two apart: a screen opened
// before the wallet was shared may still ask for one. The name can't be one another key shows,
// its own or its holder's.
export async function renameWalletKey(
  walletId: string,
  position: number,
  name: string,
): Promise<void> {
  const initialState = await loadWalletState()
  const record = initialState.wallets.find((wallet) => wallet.id === walletId)

  if (record?.kind !== 'miniscript') throw new Error('Only miniscript wallets name their keys')
  if (record.inviteLink) throw new Error(namedInPortalMessage)

  const analysis = await analyzeDescriptor(record.descriptor, record.network)

  if (analysis.keys[position]?.unspendable !== false) throw new Error('The wallet has no such key')

  const { parents } = await seedsHolding(analysis, record.network)
  const ownWallets = seedWalletNames(initialState.wallets)
  const currentShown = keyNamesFromParents(record.keyNames ?? [], analysis, parents, ownWallets)
  const problem = keyNameProblem(currentShown, position, name)

  if (problem) throw new Error(problem)

  const keyNames = analysis.keys.map((_, index) =>
    index === position ? name : keptKeyName(record.keyNames?.[index] ?? ''),
  )
  const shown = keyNamesFromParents(keyNames, analysis, parents, ownWallets)

  // One of the user's wallets' names on a key that wallet doesn't hold would show as no name.
  if (shown[position] !== name) {
    throw new Error(`${name} reads as one of your wallets, so only its own keys go by it`)
  }

  await updateWalletState((state) => {
    const current = state.wallets.find((wallet) => wallet.id === walletId)

    if (current?.kind !== 'miniscript') throw new Error('Saffron no longer has this wallet')
    // The wallet may have been shared while the name was checked.
    if (current.inviteLink) throw new Error(namedInPortalMessage)

    return {
      state: {
        ...state,
        wallets: state.wallets.map((wallet) =>
          wallet.id === walletId ? { ...wallet, keyNames } : wallet,
        ),
      },
      result: undefined,
    }
  })
}
