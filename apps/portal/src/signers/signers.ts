import { ledgerSigner } from './ledger-signer'
import { saffronSigner } from './saffron-signer'
import type { Signer } from './signer'

const signers: readonly Signer[] = [saffronSigner, ledgerSigner]

// The wallets this browser can call, Saffron first. A screen offers each of them beside files.
export function availableSigners(): Signer[] {
  return signers.filter((signer) => signer.available())
}

// What a card says where nothing can prove a key yet: this browser reaches no signer, and a proof
// PSBT is made for a built wallet.
export const proofWaitsMessage =
  'Once every key is in, confirm with a PSBT file, or open this page with Saffron or a Ledger.'

export type SignerChoices = {
  lead: Signer | null // its button is the proposal's one action
  rest: Signer[] // in the menu beside it
}

// The signers a proposal offers while a member can still sign it: one leads, a preferred one
// before any other, and the rest wait in the menu beside it with what files do.
export function signerChoices(signing: boolean): SignerChoices {
  const offered = signing ? availableSigners() : []
  const lead = offered.find((signer) => signer.preferred) ?? offered[0] ?? null

  return { lead, rest: offered.filter((signer) => signer !== lead) }
}
