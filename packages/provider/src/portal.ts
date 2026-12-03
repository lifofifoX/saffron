import type { WalletBackup } from '@saffron/miniscript'
import type { ProviderNetwork } from './miniscript'

// Saffron's wallet IDs are UUIDs; neither side reads a longer one.
export const maximumWalletIdLength = 64

// A miniscript wallet of the seed that signed in, with its invite link at the portal, if it has
// one, and then the wallet as its backup keeps it. The portal holds the link to that wallet: on a
// relay that lost a wallet, whoever holds its link can set up another one under it.
export type PortalWallet = {
  walletId: string
  name: string
  network: ProviderNetwork
  inviteLink: string | null
  backup: WalletBackup | null // null without an invite link
}

// Saffron's methods for portals: signInToPortal for any site Saffron can trust as one, which approving
// trusts, and the rest for the portals the user trusts.
export type PortalRequests = {
  // Signs the portal's sign-in text with a key the seed the user picks makes for the portal alone,
  // linked to none of its coins. Returns the account, the signature, the key that seals the
  // account's list of wallets, base64url, the seed's 8-hex master key fingerprint for the portal
  // to identify the wallet locally, and the seed's miniscript wallets, which the window names.
  signInToPortal(options: { challenge: string }): Promise<{
    account: string
    signature: string
    listKey: string
    fingerprint: string
    wallets: PortalWallet[]
  }>
  // Signs a member statement with a seed's key of a miniscript wallet, [fingerprint/87'/c'/n']xpub,
  // as a legacy signed message by that key, so the other members see who holds it. The statement
  // must name the calling portal's origin, since a proof counts only at the portal it names.
  proveMiniscriptKey(options: {
    network: ProviderNetwork
    key: string
    statement: string
  }): Promise<{ signature: string }>
  // Asks the user to set up one of the wallets signInToPortal named here. Returns a handoff that
  // works as the one in ?open=<handoff> does, with openMiniscriptWallet, proveMiniscriptHandoff
  // and keepMiniscriptInviteLink.
  setUpMiniscriptWallet(options: { walletId: string }): Promise<{ handoff: string }>
}
