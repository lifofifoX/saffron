import { Button, Notice } from '@saffron/ui'
import { useState } from 'preact/hooks'
import { saffronWallets } from '../../account/saffron-wallets'
import type { PortalSession } from '../../account/session'
import { keptWallet, walletList } from '../../account/wallet-list'
import { acceptInvite, awaitsInvite, leaveWallet, walletSecret } from '../../account/wallet-secrets'
import { useEventLog } from '../../events/use-event-log'
import { isTakenWithoutSetup } from '../../setup/kept-wallet'
import { setUpAgain } from '../../setup/restore'
import { WalletKeyword } from '../components/keywords'
import { errorMessage } from '../error-message'
import { navigate } from '../navigation'
import type { WalletSection } from '../routes'
import { useSetUp } from '../use-set-up'
import { ReplacedWallet } from '../wallet/replaced-wallet'
import { WalletView } from '../wallet/wallet-view'

type WalletPageProps = { walletId: string; section: WalletSection; session: PortalSession }

export function WalletPage({ walletId, section, session }: WalletPageProps) {
  const secret = walletSecret(walletId)

  if (!secret) {
    return (
      <Notice tone="info">
        This wallet isn't on your list. Open the invite link a cosigner sent you, or its backup.
      </Notice>
    )
  }

  if (awaitsInvite(secret)) return <InvitedWallet secret={secret} />

  return <ConnectedWallet key={secret} secret={secret} section={section} session={session} />
}

// Any page can send a signed-in tab to an invite link, so the portal joins the wallet, and the
// account's list takes it, only once the user says to open it.
function InvitedWallet({ secret }: { secret: string }) {
  const [error, setError] = useState<string | null>(null)

  function decline() {
    leaveWallet(secret).then(
      () => navigate('/'),
      (caught: unknown) => setError(errorMessage(caught)),
    )
  }

  return (
    <div class="flex flex-col items-start gap-3" data-testid="invited-wallet">
      <Notice tone="info">
        This invite link opens a wallet that isn't on your list. Open it only if a cosigner sent it
        to you.
      </Notice>
      {error && <Notice>{error}</Notice>}
      <div class="flex gap-2">
        <Button onClick={() => acceptInvite(secret)}>Open wallet</Button>
        <Button variant="secondary" onClick={decline}>
          Not now
        </Button>
      </div>
    </div>
  )
}

type ConnectedWalletProps = { secret: string; section: WalletSection; session: PortalSession }

function ConnectedWallet({ secret, section, session }: ConnectedWalletProps) {
  const log = useEventLog(secret, session)

  if (log.status.kind === 'failed') {
    return (
      <div class="flex flex-col gap-3">
        <Notice>{log.status.message}</Notice>
        <Button variant="secondary" onClick={log.retry}>
          Try again
        </Button>
      </div>
    )
  }

  if (log.status.kind === 'connecting') {
    return <p class="text-sm text-content-muted">Connecting…</p>
  }

  // Events with no setup among them, read or not, aren't the wallet the list keeps under the
  // link, and leave no room to set it up there again.
  if (
    !log.state.setup &&
    keptWallet(secret) &&
    isTakenWithoutSetup(log.events.length, log.skipped)
  ) {
    return <ReplacedWallet secret={secret} />
  }

  if (!log.state.setup && log.skipped > 0) {
    return <Notice tone="info">This wallet is for another network than this portal runs.</Notice>
  }

  if (!log.state.setup) return <NothingHere secret={secret} section={section} session={session} />

  return <WalletView secret={secret} setup={log.state.setup} log={log} section={section} />
}

// A wallet the relay has nothing for: on a relay that dropped the events an earlier version kept,
// or one that started fresh. An address account's list may keep a copy that sets the wallet up
// again (a fresh relay keeps no Saffron account's list), and Saffron does when it keeps this
// wallet's invite link. Either way the wallet's events arrive, and the wallet shows.
function NothingHere({ secret, section, session }: ConnectedWalletProps) {
  const listed = walletList.value.find((wallet) => wallet.secret === secret)
  const saffronWallet = saffronWallets.value.find((wallet) => wallet.secret === secret)

  // The wallet the link is held to: Saffron's, where the list's copy is another.
  const kept = keptWallet(secret)

  if (listed?.backup && kept) {
    const again = () => setUpAgain({ ...listed, backup: kept }, session)

    return <GoneWallet name={kept.name} again={again} />
  }

  if (saffronWallet)
    return (
      <NotSetUpHere
        saffronWalletId={saffronWallet.saffronWalletId}
        name={saffronWallet.name}
        secret={secret}
        section={section}
      />
    )

  return <Notice tone="info">Nothing here. Open the wallet's backup to set it up again.</Notice>
}

function GoneWallet({ name, again }: { name: string; again: () => Promise<void> }) {
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function start() {
    setWorking(true)
    setError(null)
    again()
      .catch((caught: unknown) => setError(errorMessage(caught)))
      .finally(() => setWorking(false))
  }

  return (
    <div class="flex flex-col items-start gap-3" data-testid="gone-wallet">
      <Notice tone="info">
        The portal no longer has <WalletKeyword name={name} />, but your list still does.
      </Notice>
      {error && <Notice>{error}</Notice>}
      <Button disabled={working} onClick={start}>
        {working ? 'Setting up…' : 'Set it up again'}
      </Button>
    </div>
  )
}

type NotSetUpHereProps = {
  saffronWalletId: string
  name: string
  secret: string
  section: WalletSection
}

// The wallet shows on the page that was asked for, so a payment Send handed over still fills its
// form once the wallet is shared. It is set up under the link this page is at, which whoever was
// given that link before can open again, unless the account's list has the wallet at another
// link, where it opens instead (`listedSecret`), so the page says both.
function NotSetUpHere({ saffronWalletId, name, secret, section }: NotSetUpHereProps) {
  const setUp = useSetUp()

  return (
    <div class="flex flex-col items-start gap-3" data-testid="not-set-up-here">
      <Notice tone="info">
        <WalletKeyword name={name} /> isn't at this portal under the invite link Saffron keeps.
        Sharing reopens it for everyone who has that link, or opens your copy if your list already
        has one.
      </Notice>
      {setUp.error && <Notice>{setUp.error}</Notice>}
      <Button
        disabled={setUp.working !== null}
        onClick={() => setUp.start(saffronWalletId, secret, section)}
      >
        {setUp.working ? 'Sharing…' : 'Share in portal'}
      </Button>
    </div>
  )
}
