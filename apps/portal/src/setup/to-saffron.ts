import type { MiniscriptNetwork } from '@saffron/miniscript'
import { inviteLink } from '../events/invite-link'
import { requireSaffron } from '../saffron'

// A Saffron from before its answer said whether the backup is saved sends no backedUp.
export type SavedToSaffron = { name: string; added: boolean; backedUp?: boolean }

// Saffron adds the wallet from its backup file, with its invite link here. For a wallet it already
// has it keeps only the invite link, and added is false.
export function addToSaffron(
  network: MiniscriptNetwork,
  backup: string,
  secret: string,
): Promise<SavedToSaffron> {
  return requireSaffron().addMiniscriptWallet({
    network,
    wallet: backup,
    inviteLink: inviteLink(secret),
  })
}

// Saffron shows none of a wallet's addresses until its backup file is saved there, which the
// member may not have done in Saffron's window. A Saffron that doesn't say has a wallet it just
// added still to back up, and one it already had isn't known to need it, so no reminder is due.
export function savedToSaffronMessage({ name, added, backedUp = !added }: SavedToSaffron): string {
  const saved = added ? `Saved ${name} to Saffron.` : `Saffron opens this page from ${name} now.`

  return backedUp ? saved : `${saved} Back it up there to see its addresses.`
}
