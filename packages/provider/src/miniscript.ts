import type { RawSignature, SpendPath } from '@saffron/miniscript'

export type ProviderNetwork = 'mainnet' | 'regtest'

export type ProposalFeeChoice = 'slow' | 'normal' | 'fast'

// The payment Saffron's Send screen fills in for a path the seed completes only with cosigners.
export type ProposalDraftPayment =
  | {
      kind: 'bitcoin'
      recipient: string
      amount: string
      sendMax: boolean
      pathIndex: number
      fee: ProposalFeeChoice
    }
  | {
      kind: 'inscription'
      recipient: string
      inscriptionId: string
      outpoint: string // the coin Send showed it on, as txid:vout
      pathIndex: number
      fee: ProposalFeeChoice
    }

// A spend draft handed from Saffron's Send screen to a trusted portal via a one-time handoff.
// None of these fields travel in the URL; only the opaque handoff UUID does.
// lockedOutpoints names the wallet's coins the user locked in Saffron, each as txid:vout. Saffron
// signs no proposal that spends one, so the proposal made of the draft picks none of them.
export type ProposalDraftHandoff = ProposalDraftPayment & { lockedOutpoints: string[] }

// Saffron's methods for miniscript wallets. Each but opening a handoff, proving it and keeping its
// invite link names the network it expects; those three, reading a handoff's draft, passing a
// member statement to getMiniscriptKey, and adding a wallet with its invite link answer only a
// portal the user trusts.
export type MiniscriptRequests = {
  // The next BIP87 key, [fingerprint/87'/c'/n']xpub, of the seed the user picks. A trusted portal
  // may also pass its member statement for that slot so the user shares and confirms the key in one
  // approval.
  getMiniscriptKey(options: {
    network: ProviderNetwork
    statement?: string
  }): Promise<{ key: string; signature?: string }>
  // A descriptor or a Saffron backup file's text, added under the seed that holds one of its keys.
  // The portal also passes the wallet's invite link, which Saffron keeps to open the wallet there
  // later; for a wallet Saffron already has, it keeps only the invite link, and added is false.
  // backedUp says whether Saffron counts the wallet's backup file as saved, before which it shows
  // none of the wallet's addresses.
  addMiniscriptWallet(options: {
    network: ProviderNetwork
    wallet: string
    inviteLink?: string
  }): Promise<{ name: string; added: boolean; backedUp: boolean }>
  // Saffron opens the default portal at ?open=<handoff> for a wallet that isn't at a portal yet.
  // With that handoff the portal reads the wallet's backup file, the seed's key in it that opens
  // the file, and the wallet's ID (plus any spend draft Saffron handed over), optionally proves
  // that opening key for its member statement once, opens or sets the wallet up, then hands its
  // invite link back. Each works once per handoff, in that order, and only for the portal the
  // handoff was made for.
  openMiniscriptWallet(options: { handoff: string }): Promise<{
    wallet: string
    key: string
    walletId: string
    draft?: ProposalDraftHandoff | null
  }>
  // Signs a member statement with the opening key of the wallet this open handoff carries, once,
  // after openMiniscriptWallet and before keepMiniscriptInviteLink, so sharing a wallet from
  // Saffron confirms the member in the same flow. The statement must name the calling portal's
  // origin.
  proveMiniscriptHandoff(options: {
    handoff: string
    statement: string
  }): Promise<{ signature: string }>
  // Reads a one-time spend draft Saffron minted when opening a wallet that is already at a portal
  // (?draft=<handoff>). The portal names the wallet its page built, by network and descriptor, and
  // Saffron hands the draft to no other wallet: an invite link can come to hold another. Works once
  // and only for the portal the handoff was made for.
  openMiniscriptDraft(options: {
    handoff: string
    network: ProviderNetwork
    descriptor: string
  }): Promise<{ draft: ProposalDraftHandoff }>
  keepMiniscriptInviteLink(options: {
    handoff: string
    inviteLink: string
  }): Promise<{ name: string }>
  // Signs an unsigned transaction that spends a miniscript wallet's coins along one of its paths,
  // after Saffron rebuilds it from its own coins. Returns the seed's signatures, not a PSBT.
  signMiniscriptTransaction(options: {
    network: ProviderNetwork
    transaction: string // unsigned, hex
    path: SpendPath
  }): Promise<{ signatures: RawSignature[] }>
}
