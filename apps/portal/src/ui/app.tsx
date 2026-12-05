import { Button, Notice } from '@saffron/ui'
import { useEffect } from 'preact/hooks'
import { currentSession, type PortalSession } from '../account/session'
import { loadWalletList, walletListState } from '../account/wallet-list'
import { startEngine } from '../engine/engine-client'
import { currentRoute } from './navigation'
import { CreatePage } from './pages/create-page'
import { HomePage } from './pages/home-page'
import { OpenPage } from './pages/open-page'
import { SignInPage } from './pages/sign-in-page'
import { WalletPage } from './pages/wallet-page'
import type { Route } from './routes'
import { AppShell } from './shell/app-shell'

// Every page needs a signed-in account, and its list of miniscript wallets read.
export function App() {
  const route = currentRoute.value
  const session = currentSession.value

  if (!session) return <SignInPage />

  return <SignedIn key={session.account} session={session} route={route} />
}

function SignedIn({ session, route }: { session: PortalSession; route: Route }) {
  const list = walletListState.value
  const current = list.account === session.account

  useEffect(() => {
    loadWalletList(session)
  }, [session])

  // The engine loads while the list is read, ahead of the first page that calls it.
  useEffect(startEngine, [])

  return (
    <AppShell session={session} route={route}>
      {(!current || list.kind === 'loading') && (
        <p class="text-sm text-content-muted">Loading your wallets…</p>
      )}
      {current && list.kind === 'failed' && (
        <div class="flex flex-col items-start gap-3">
          <Notice>{list.message}</Notice>
          <Button variant="secondary" onClick={() => loadWalletList(session)}>
            Try again
          </Button>
        </div>
      )}
      {current && list.kind === 'ready' && <RoutePage route={route} session={session} />}
    </AppShell>
  )
}

function RoutePage({ route, session }: { route: Route; session: PortalSession }) {
  switch (route.kind) {
    case 'home':
      return <HomePage session={session} />
    case 'new':
      return <CreatePage />
    case 'open':
      return <OpenPage handoff={route.handoff} />
    case 'wallet':
      return (
        <WalletPage
          key={route.walletId}
          walletId={route.walletId}
          section={route.section}
          session={session}
        />
      )
    case 'invite':
      return null // opened as its wallet's page as it's read
    case 'incomplete':
      return <Notice>This link is incomplete. Ask for the whole link again.</Notice>
    case 'unknown':
      return <Notice tone="info">The portal has no page here.</Notice>
  }
}
