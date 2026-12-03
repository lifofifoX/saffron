import type { MemberStatement } from '@saffron/core'
import {
  checkKeyNames,
  distinctKeyNames,
  keptKeyName,
  receiveAndChangeEnding,
  templateKeyEnding,
  templateKeyPlaceholders,
  type WalletAnalysis,
  type WalletBackup,
} from '@saffron/miniscript'
import { hex } from '@scure/base'
import type { PortalSession } from '../account/session'
import { keepBackup, type ListedWallet, type MyKey, rememberMyKey } from '../account/wallet-list'
import { portalNetwork, portalOrigin } from '../config'
import { compilePolicy } from '../engine/engine-client'
import { createWallet } from '../events/create-wallet'
import {
  type KeyEvent,
  type MemberEvent,
  provesSlot,
  type SetupEvent,
  type WalletEvent,
} from '../events/wallet-events'
import { newWalletSecret, walletIdOf } from '../events/wallet-keys'
import { extendedKeyOf, normalizedKey } from './key-expression'
import { type OpenedBackup, publicKeysOf } from './open-backup'
import { compileTextOf, contextFor, setupTextProblem } from './setup-text'

// descriptor: the wallet's, as the engine writes it, which a backup may write another way
export type RestoredWallet = { setup: SetupEvent; keys: KeyEvent[]; descriptor: string }

const changedMessage = "This backup doesn't rebuild the same wallet here"

// Sets the backup's wallet up at the relay, under a new secret unless it goes back under one the
// relay has nothing for, and returns the secret. The key that opened the backup is the account's
// own, so it's the one the account proves first. The list keeps the backup's copy and that key
// before the wallet is claimed, so a full list leaves no wallet nobody can find, and the wallet's
// page knows the keys that reach it for the wallet this account restored. The list is the
// session's account's: another account's, signed in since, is told nothing of the wallet.
export async function restoreWallet(
  { backup, extendedKey }: OpenedBackup,
  session: PortalSession,
  secret = newWalletSecret(),
  prove?: (statement: MemberStatement) => Promise<string>,
): Promise<string> {
  const { setup, keys, descriptor } = await restoredWallet(backup)
  const [own] = ownKeys(keys, [extendedKey])

  // The list tells its wallet apart by the descriptor the engine builds from the events.
  await keepBackup(secret, { ...backup, descriptor }, session.account)

  if (own) await rememberMyKey(secret, setup.name, own, session.account)

  const memberEvent =
    own && prove
      ? async (author: string): Promise<readonly WalletEvent[]> => {
          const wallet = { portal: portalOrigin(), walletId: walletIdOf(secret) }
          const signature = await prove({ ...wallet, author, slot: own.slot })
          const event: MemberEvent = { kind: 'member', slot: own.slot, signature }

          if (!provesSlot({ setup, slots: keys }, wallet, { author, event })) {
            throw new Error("This signature doesn't prove the key in that slot.")
          }

          return [event]
        }
      : undefined

  await createWallet(secret, session, [setup, ...keys], memberEvent)

  return secret
}

// A listed wallet the relay no longer has goes back under the same secret, from the list's copy, so
// every member's link opens it again. Each member's keys are theirs again wherever they land
// (`addedHereOf`).
export async function setUpAgain(
  { secret, backup }: ListedWallet,
  session: PortalSession,
): Promise<void> {
  if (!backup) throw new Error("Your list doesn't keep this wallet yet")

  const { setup, keys } = await restoredCopy(backup)

  await createWallet(secret, session, [setup, ...keys])
}

// The list's own copy as a wallet to post. Its names may be from before a name could be refused,
// and read as none where they would be now, as they do everywhere else a kept wallet shows.
export function restoredCopy(backup: WalletBackup): Promise<RestoredWallet> {
  return restoredWallet({ ...backup, keyNames: distinctKeyNames(backup.keyNames) })
}

// A listed wallet whose link now opens another wallet is set up under a new secret, from the
// list's copy: the old link is taken. The list has it there, with the copy and the keys the account
// added, before the wallet is claimed, so a full list stops it, and a set-up that stops before
// anything is posted shows as gone from the portal, to set up again, or once some of it is posted
// as still missing keys, to add. The old entry stays, and keeps refusing what its link opens,
// however that link is reached.
export async function setUpAtNewLink(
  { backup, myKeys }: Pick<ListedWallet, 'backup' | 'myKeys'>,
  session: PortalSession,
): Promise<string> {
  if (!backup) throw new Error("Your list doesn't keep this wallet yet")

  const secret = newWalletSecret()
  const { setup, keys, descriptor } = await restoredCopy(backup)
  const own = ownKeys(
    keys,
    myKeys.map(({ key }) => extendedKeyOf(key)),
  )

  await keepBackup(secret, { ...backup, descriptor }, session.account)

  for (const key of own) await rememberMyKey(secret, setup.name, key, session.account)

  await createWallet(secret, session, [setup, ...keys])

  return secret
}

// A wallet can outlive what the relay keeps for it, as on a relay that dropped the events an
// earlier version kept or one that started fresh, so a backup sets it up again: the descriptor's
// template as the setup text, with Taproot's unspendable key written out, and every other key in
// its own slot, once however often the template uses it, under the name the backup gives it.
export async function restoredWallet(backup: WalletBackup): Promise<RestoredWallet> {
  if (backup.network !== portalNetwork) {
    throw new Error('This backup is for another network than this portal runs.')
  }

  const analysis = await compilePolicy({
    text: backup.descriptor,
    keys: [],
    context: contextFor(backup.descriptor, 'tr'),
    network: backup.network,
  })

  checkKeyNames(backup.keyNames, analysis)

  const { text, slotKeys, slotPositions } = withSlots(analysis)
  const setup: SetupEvent = {
    kind: 'setup',
    name: backup.name,
    network: backup.network,
    context: contextFor(text, 'tr'),
    text,
    // A key the backup didn't name stays unnamed, and shows as its slot's letter.
    keyNames: slotPositions.map((position) => keptKeyName(backup.keyNames[position] ?? '')),
    createdAtHeight: backup.createdAtHeight,
  }

  await checkSameWallet(setup, slotKeys, analysis)

  return {
    setup,
    keys: slotKeys.map((key, slot) => ({ kind: 'key', slot, key, source: 'backup' })),
    descriptor: analysis.descriptor,
  }
}

// The slots holding one of these keys, by public key.
function ownKeys(keys: readonly KeyEvent[], extendedKeys: readonly string[]): MyKey[] {
  const own = new Set(
    extendedKeys.flatMap((extendedKey) =>
      publicKeysOf(extendedKey).map((publicKey) => hex.encode(publicKey)),
    ),
  )

  return keys.flatMap(({ slot, key }) =>
    publicKeysOf(extendedKeyOf(key)).some((publicKey) => own.has(hex.encode(publicKey)))
      ? [{ slot, key }]
      : [],
  )
}

type Slots = { text: string; slotKeys: string[]; slotPositions: number[] }

function withSlots(analysis: WalletAnalysis): Slots {
  const slotKeys: string[] = []
  const slotPositions: number[] = []
  const slotOfPosition = new Map<number, number>()
  const text = analysis.walletPolicy.template.replace(
    templateKeyPlaceholders(),
    (_, written: string) => {
      const position = Number(written)
      const key = analysis.keys[position]

      if (!key) throw new Error(changedMessage)
      if (key.unspendable) return `${key.extendedKey}${receiveAndChangeEnding}`

      const known = slotOfPosition.get(position)

      if (known !== undefined) return `@${known}${templateKeyEnding}`

      const normalized = normalizedKey(key.expression)

      if (!normalized) throw new Error(changedMessage)

      slotOfPosition.set(position, slotKeys.length)
      slotKeys.push(normalized)
      slotPositions.push(position)

      return `@${slotKeys.length - 1}${templateKeyEnding}`
    },
  )

  return { text, slotKeys, slotPositions }
}

// The members build the wallet from its setup and slots, so that has to give the backup's
// own descriptor.
async function checkSameWallet(
  setup: SetupEvent,
  slotKeys: string[],
  analysis: WalletAnalysis,
): Promise<void> {
  const problem = setupTextProblem(setup.text)

  if (problem) throw new Error(problem)

  const rebuilt = await compilePolicy({
    text: compileTextOf(setup.text),
    keys: slotKeys,
    context: setup.context,
    network: setup.network,
  })

  if (rebuilt.descriptor !== analysis.descriptor) throw new Error(changedMessage)
}
