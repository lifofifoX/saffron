import { type MemberStatement, memberStatement } from '@saffron/core'
import type { WalletBackup } from '@saffron/miniscript'
import type { ProposalDraftHandoff } from '@saffron/provider'
import { linkSaffronWallet } from '../account/saffron-wallets'
import {
  currentSession,
  type PortalSession,
  signedInSession,
  signInFirstMessage,
} from '../account/session'
import { keptWallet, sameWallet, walletList } from '../account/wallet-list'
import { inviteLink } from '../events/invite-link'
import { walletIdOf } from '../events/wallet-keys'
import { requireSaffron } from '../saffron'
import { moveDraftHandoff, rememberProposalDraft } from '../spend/handoff-draft'
import { openWithKey } from './open-backup'
import { restoreWallet } from './restore'

// Saffron hands over a wallet's backup, and the key that opens it, for a handoff it made, and keeps
// the invite link it gets back to open next time. A wallet the account's list already has, as after
// restoring Saffron, opens as the list has it; one whose invite link in Saffron leads to nothing at
// the relay is set up again under that link's secret; any other is set up under a new secret.
// What Saffron hands over is for the account that asked. One that signed out while Saffron answered
// gets no wallet set up or opened, and neither the wallet nor the draft of a payment is kept for
// the next account in this tab.
export async function openFromSaffron(
  handoff: string,
  existingSecret?: string,
  session: PortalSession = signedInSession(),
): Promise<{ secret: string; draft: ProposalDraftHandoff | null }> {
  const saffron = requireSaffron()
  const {
    wallet,
    key,
    walletId: saffronWalletId,
    draft,
  } = await saffron.openMiniscriptWallet({ handoff })

  requireStillSignedIn(session)

  const opened = openWithKey(wallet, key)
  const prove =
    typeof saffron.proveMiniscriptHandoff === 'function'
      ? async (statement: MemberStatement) => {
          const { signature } = await saffron.proveMiniscriptHandoff({
            handoff,
            statement: memberStatement(statement),
          })

          requireStillSignedIn(session)

          return signature
        }
      : undefined
  const secret =
    listedSecret(opened.backup) ?? (await restoreWallet(opened, session, existingSecret, prove))

  await saffron.keepMiniscriptInviteLink({ handoff, inviteLink: inviteLink(secret) })

  requireStillSignedIn(session)

  linkSaffronWallet(saffronWalletId, secret, opened.backup)

  return { secret, draft: draft ?? null }
}

// The page Saffron opened at ?open=<handoff> for Send's Continue in portal. The wallet is set up
// whether or not the member stays, but the payment is kept for its form only while that page is
// still open: one the member walked away from fills no form later, and takes them nowhere.
export async function openForPayment(
  handoff: string,
  pageLeft: () => boolean,
): Promise<{ secret: string; hasDraft: boolean } | null> {
  const { secret, draft } = await openFromSaffron(handoff)

  if (pageLeft()) return null
  if (draft) rememberProposalDraft(walletIdOf(secret), draft)

  return { secret, hasDraft: draft !== null }
}

// The user approves in Saffron, which makes the handoff, for the account that asked: the approval
// waits on the user, and whoever is signed in when it lands may be someone else. A payment Send
// handed to the link the wallet was asked from goes with the wallet to the link it is set up at.
export async function setUpFromSaffron(
  saffronWalletId: string,
  existingSecret?: string,
): Promise<string> {
  const session = signedInSession()
  const { handoff } = await requireSaffron().setUpMiniscriptWallet({ walletId: saffronWalletId })

  requireStillSignedIn(session)

  const { secret } = await openFromSaffron(handoff, existingSecret, session)

  if (existingSecret) moveDraftHandoff(walletIdOf(existingSecret), walletIdOf(secret))

  return secret
}

function requireStillSignedIn(session: PortalSession): void {
  if (currentSession.value?.session !== session.session) throw new Error(signInFirstMessage)
}

// The link the list has the wallet under, while that link is held to it. Where Saffron keeps the
// link for another wallet, that one is what its page shows, and a payment drafted for this wallet
// would fill the other's form.
function listedSecret(backup: WalletBackup): string | null {
  const listed = walletList.value.find((wallet) => {
    const held = keptWallet(wallet.secret)

    return wallet.backup && held && sameWallet(wallet.backup, backup) && sameWallet(held, backup)
  })

  return listed?.secret ?? null
}
