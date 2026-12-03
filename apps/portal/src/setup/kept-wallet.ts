import type { WalletBackup } from '@saffron/miniscript'
import { sameWallet } from '../account/wallet-list'
import { compilePolicy, EngineUnavailableError } from '../engine/engine-client'
import type { SetupEvent } from '../events/wallet-events'
import { restoredCopy } from './restore'
import { compileTextOf } from './setup-text'

// Whether what a link's events hold is the wallet the account's list keeps a copy of under it. On
// a relay that lost a wallet's events, whoever holds the link can set up another wallet there, and
// the copy is how the account tells its own apart, so nothing of a wallet shows until this says
// yes. With every key in, it is the copy's wallet when the engine compiles it to the copy's
// descriptor, with no chain read that could fail. Still missing keys, only the copy being set up
// again looks like it: that setup, and the copy's own key in each slot filled so far. Anything
// else is another wallet, one the engine refuses to compile included. The engine failing itself is
// no answer, and is thrown on.
export async function isKeptWallet(
  kept: WalletBackup,
  setup: SetupEvent,
  slotKeys: readonly (string | null)[],
): Promise<boolean> {
  try {
    const keys = slotKeys.flatMap((key) => (key === null ? [] : [key]))

    return keys.length === slotKeys.length
      ? await buildsKeptWallet(kept, setup, keys)
      : await isBeingSetUpAgain(kept, setup, slotKeys)
  } catch (error) {
    if (error instanceof EngineUnavailableError) throw error

    return false
  }
}

// A kept link with events but no setup among them isn't gone from the portal: the relay replays
// those events ahead of any the member posts, so the copy can't be set up again under it. It is
// taken, like one that holds another wallet. skipped: events the portal couldn't read.
export function isTakenWithoutSetup(readable: number, skipped: number): boolean {
  return readable + skipped > 0
}

async function buildsKeptWallet(
  kept: WalletBackup,
  setup: SetupEvent,
  keys: string[],
): Promise<boolean> {
  const { descriptor } = await compilePolicy({
    text: compileTextOf(setup.text),
    keys,
    context: setup.context,
    network: setup.network,
  })

  return sameWallet(kept, { network: setup.network, descriptor })
}

async function isBeingSetUpAgain(
  kept: WalletBackup,
  setup: SetupEvent,
  slotKeys: readonly (string | null)[],
): Promise<boolean> {
  const again = await restoredCopy(kept)

  return (
    again.setup.network === setup.network &&
    again.setup.context === setup.context &&
    again.setup.text === setup.text &&
    again.keys.length === slotKeys.length &&
    slotKeys.every((key, slot) => key === null || key === again.keys[slot]?.key)
  )
}
