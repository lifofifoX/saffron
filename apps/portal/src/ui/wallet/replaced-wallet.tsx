import { Button, Notice } from '@saffron/ui'
import { useEffect, useState } from 'preact/hooks'
import { requireStillSignedIn, signedInSession } from '../../account/session'
import {
  anotherWalletMessage,
  keepBackup,
  keptWallet,
  rememberWallet,
  sameWallet,
  walletList,
} from '../../account/wallet-list'
import { walletIdOf } from '../../events/wallet-keys'
import { setUpAtNewLink } from '../../setup/restore'
import { WalletKeyword } from '../components/keywords'
import { errorMessage } from '../error-message'
import { navigate, showWallet } from '../navigation'
import { walletPath } from '../routes'

// A link that opens another wallet than the one it is held to, the list's copy or else the wallet
// Saffron keeps the link for: on a relay that lost the wallet's events, whoever holds the link can
// set up a different one in its place. The page shows nothing of it, and sets the kept wallet up
// under a new link, once. The list takes the old link with that copy first, if it hadn't, and the
// entry stays, so the link stays refused however it is opened, from Saffron too, and leads to the
// wallet at its new link.
export function ReplacedWallet({ secret }: { secret: string }) {
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const listed = walletList.value.find((wallet) => wallet.secret === secret)
  const copy = keptWallet(secret)
  const elsewhere = walletList.value.find(
    (wallet) =>
      wallet.secret !== secret && copy && wallet.backup && sameWallet(wallet.backup, copy),
  )

  // The list takes the refused link with the kept wallet as its copy, here too, where the link
  // holds no setup and no page of a wallet ever showed: Saffron may keep another link for the
  // wallet later, and the list's copy is what refuses this one from then on.
  useEffect(() => {
    if (!copy) return

    rememberWallet(secret, copy.name).catch((caught: unknown) => setError(errorMessage(caught)))
  }, [secret])

  // The list takes the new link before the wallet is posted there, so not while that runs.
  const again = working ? undefined : elsewhere

  function setUp() {
    if (!copy) return

    // The session that asked, whoever is signed in by the time the list has the copy.
    const session = signedInSession()

    setWorking(true)
    setError(null)
    keepBackup(secret, copy, session.account)
      .then(() => {
        requireStillSignedIn(session)

        return setUpAtNewLink({ backup: copy, myKeys: listed?.myKeys ?? [] }, session)
      })
      .then((link) => {
        requireStillSignedIn(session)
        showWallet(link)
      })
      .catch((caught: unknown) => {
        setError(errorMessage(caught))
        setWorking(false)
      })
  }

  return (
    <div class="flex flex-col items-start gap-3" data-testid="replaced-wallet">
      <Notice>
        {anotherWalletMessage} Don't use what it shows.
        {copy && (
          <span class="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span>Expected </span>
            <WalletKeyword name={copy.name} />
          </span>
        )}
      </Notice>
      {error && <Notice>{error}</Notice>}
      {again ? (
        <Button onClick={() => navigate(walletPath(walletIdOf(again.secret)))}>
          Open {again.name} at its new link
        </Button>
      ) : (
        <Button disabled={working || !copy} onClick={setUp}>
          {working ? 'Setting up…' : `Set ${copy?.name ?? 'yours'} up at a new link`}
        </Button>
      )}
    </div>
  )
}
