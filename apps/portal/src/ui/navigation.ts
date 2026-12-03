import { signal } from '@preact/signals'
import { onSessionEnd } from '../account/session'
import { noteInvitedWallet, noteOpenedWallet } from '../account/wallet-secrets'
import {
  clearProposalDraft,
  dismissDraftRefusal,
  holdsPaymentFor,
  rememberDraftHandoff,
} from '../spend/handoff-draft'
import { parseRoute, type Route, type WalletSection, walletLeft, walletPath } from './routes'

type WalletRoute = Extract<Route, { kind: 'wallet' }>

export const currentRoute = signal<Route>({ kind: 'home' })

// What the history entry of a form that opens with a payment from Saffron is marked with.
const paymentEntry = { payment: true }

export function startRouting(): void {
  showRoute()
  window.addEventListener('popstate', showRoute)
  // A pasted invite link on the page already open changes only the hash.
  window.addEventListener('hashchange', showRoute)
  // A tab that goes to another site has left the page, though the browser may keep the page as it
  // was and show it again on Back. What it held of a payment goes as it leaves, and shown again
  // it reads its history entry as a reload would.
  window.addEventListener('pagehide', dropPayment)
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) showRoute()
  })
}

function dropPayment(): void {
  const route = currentRoute.value

  if (route.kind === 'wallet') clearProposalDraft(route.walletId)
}

// A payment Send handed over lasts while its wallet's page stays open, whatever the page shows:
// the wallet, an invite that waits to be opened, or nothing yet while the account's list loads. A
// form opened on a later visit starts empty, not with a recipient and an amount the member may
// have changed, or turned down, since.
function showRoute(): void {
  const route = readRoute()
  const left = walletLeft(currentRoute.value, route)

  if (left !== null) clearProposalDraft(left)

  currentRoute.value = route
}

// A handoff Saffron opened the tab with is for the account signed in then. Kept when that session
// ends, it would be answered for the next account to sign in on the tab, with the payment that
// came with it. A payment's form goes with the session too, and whoever signs in next finds the
// wallet's overview, not an empty form in its place.
onSessionEnd(() => {
  const route = currentRoute.value

  if (route.kind === 'open') navigate('/', true)
  if (route.kind === 'wallet' && isPaymentEntry(history.state)) {
    navigate(walletPath(route.walletId), true)
  }
})

// Going to the page already open adds no history entry, so Back still leaves it. A proposal's
// sheet opens over its page and gives it back, so the page stays where it was scrolled to.
export function navigate(path: string, replace = false): void {
  const from = currentRoute.value
  const next = parseRoute(new URL(path, location.origin))
  const entry = showsPayment(next) ? paymentEntry : null

  if (replace || path === `${location.pathname}${location.search}`) {
    history.replaceState(entry, '', path)
  } else {
    history.pushState(entry, '', path)
  }

  showRoute()

  if (!sheetOver(from, next) && !sheetOver(next, from)) window.scrollTo(0, 0)
}

// Whether one route is a proposal's sheet and the other a page it opens over, in one wallet.
function sheetOver(sheet: Route, page: Route): boolean {
  if (sheet.kind !== 'wallet' || page.kind !== 'wallet') return false
  if (sheet.walletId !== page.walletId || sheet.section.kind !== 'proposal') return false

  return page.section.kind === 'overview' || page.section.kind === 'proposals'
}

// A new wallet's page, in place of the page that made it.
export function showWallet(secret: string, section: WalletSection = { kind: 'overview' }): void {
  history.replaceState(null, '', '/')
  navigate(walletPath(noteOpenedWallet(secret), section))
}

// A forgotten wallet's page gives way to the start page, so nothing on it lists the wallet again.
export function leaveWalletPage(walletId: string): void {
  const route = currentRoute.value

  if (route.kind === 'wallet' && route.walletId === walletId) navigate('/')
}

// An invite opens its wallet's page in its place, so the secret leaves the address bar and back and
// forward. The page asks before it opens a wallet the account doesn't have. A handoff from Saffron
// leaves the address the same way, and lasts as the page it opened: going back to that entry,
// from another page or as another account, finds none.
function readRoute(): Route {
  const route = parseRoute(new URL(location.href))

  if (route.kind === 'open') history.replaceState(null, '', '/')
  if (route.kind === 'wallet') return withoutLostPayment(route)
  if (route.kind !== 'invite') return route

  const walletId = noteInvitedWallet(route.secret)
  const section: WalletSection = route.draft ? { kind: 'new-proposal' } : { kind: 'overview' }

  if (route.draft) rememberDraftHandoff(walletId, route.draft)

  history.replaceState(route.draft ? paymentEntry : null, '', walletPath(walletId, section))

  return { kind: 'wallet', walletId, section }
}

function showsPayment(route: Route): boolean {
  return (
    route.kind === 'wallet' &&
    route.section.kind === 'new-proposal' &&
    holdsPaymentFor(route.walletId)
  )
}

// A payment lasts as long as its wallet's page, and its entry outlives both: a reload opens it
// again, and so does going back to it from another page. The form it would open then is empty and
// knows none of the coins locked in Saffron, where the member last saw their payment or why
// Saffron refused it. So the entry opens the wallet's overview, and an empty proposal is one the
// member starts there.
function withoutLostPayment(route: WalletRoute): WalletRoute {
  if (!isPaymentEntry(history.state) || showsPayment(route)) return route

  history.replaceState(null, '', walletPath(route.walletId))

  return { ...route, section: { kind: 'overview' } }
}

// The empty proposal a member starts where Saffron refused their payment is theirs from then on:
// its entry is an ordinary form's, which going back to from another section opens again.
export function startEmptyProposal(walletId: string): void {
  dismissDraftRefusal(walletId)
  history.replaceState(null, '', `${location.pathname}${location.search}`)
}

function isPaymentEntry(entry: unknown): boolean {
  return typeof entry === 'object' && entry !== null && 'payment' in entry
}
