import type { MemberStatement } from '@saffron/core'
import type { MiniscriptNetwork, WalletAnalysis } from '@saffron/miniscript'
import type { SaffronWallet } from '../account/saffron-wallets'
import type { SignaturesEvent } from '../events/transaction-events'
import type { KeySource } from '../events/wallet-events'
import type { ProposalView } from '../spend/proposal-views'

// What a signer returns when adding a key: the key itself, plus an optional membership proof
// signature when the signer proves ownership in the same approval.
export type SharedKey = { key: string; signature?: string }

// What the portal asks of a cosigner's wallet that the page can call: a key for a new wallet, a
// signature proving the key is theirs, a proposal's signatures, and a sign-in. A wallet the page
// can't call gives the same four through files and pasted text (file-signer.ts).
export type Signer = {
  id: 'saffron' | 'ledger'
  name: string // as buttons name it: Sign with Ledger
  nameWithArticle: string // Use a Ledger
  preferred: boolean // its buttons stand out from the others'
  keySource: KeySource // what a key event says of where its key came from
  asksAccount: boolean // the person picks which of the wallet's accounts gives the key
  available: () => boolean
  // A BIP87 account key in the portal's one spelling. The account counts only for a wallet that
  // asks for one. When statement is passed and the signer supports bundled confirmation, it returns
  // the proof signature alongside the key.
  key: (
    network: MiniscriptNetwork,
    account: number,
    statement?: MemberStatement,
  ) => Promise<SharedKey>
  // A legacy signed message by the key over the member statement.
  prove: (network: MiniscriptNetwork, key: string, statement: MemberStatement) => Promise<string>
  sign: (request: SigningRequest) => Promise<SignaturesEvent>
  signIn: (text: string) => Promise<SignedIn>
}

export type SigningRequest = {
  view: ProposalView
  network: MiniscriptNetwork
  walletName: string
  analysis: WalletAnalysis
}

// Who signed the sign-in text. Only Saffron brings a key for the account's list and names the
// seed's wallets; Saffron and Ledger each bring their master key fingerprint for the top bar.
export type SignedIn = {
  account: string
  signature: string
  listKey: string | null
  fingerprint: string | null
  saffronWallets: SaffronWallet[]
}
