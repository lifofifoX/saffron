import { signal } from '@preact/signals'
import { mapWithConcurrency } from '@saffron/chain'
import { useEffect } from 'preact/hooks'
import { currentSession, onSessionEnd, type PortalSession } from '../account/session'
import { keptWallet } from '../account/wallet-list'
import { portalOrigin } from '../config'
import { readEvents } from '../events/read-events'
import { summarizeWallet, type WalletSummary } from '../spend/wallet-summary'
import { errorMessage } from './error-message'

export type SummaryState =
  | { kind: 'reading' }
  | { kind: 'read'; summary: WalletSummary }
  | { kind: 'failed'; message: string }

// Latest summary per wallet secret, shared between the start page and the bar's tag and menu.
export const walletSummaries = signal<ReadonlyMap<string, SummaryState>>(new Map())

let lastSession: PortalSession | null = null

export function recordWalletSummary(secret: string, state: SummaryState): void {
  const next = new Map(walletSummaries.value)

  next.set(secret, state)
  walletSummaries.value = next
}

export function clearWalletSummary(secret: string): void {
  if (!walletSummaries.value.has(secret)) return

  const next = new Map(walletSummaries.value)

  next.delete(secret)
  walletSummaries.value = next
}

// The summaries go with the session, however it ends: each is kept under its wallet's secret.
onSessionEnd(() => {
  lastSession = null
  if (walletSummaries.value.size > 0) walletSummaries.value = new Map()
})

const summaryConcurrency = 3

// Bounded concurrency so several wallets load quickly without flooding the relay or Esplora.
export function useWalletSummaries(
  wallets: readonly { secret: string }[],
  session: PortalSession,
): ReadonlyMap<string, SummaryState> {
  const secrets = wallets.map((wallet) => wallet.secret).join('\n')

  useEffect(() => {
    let current = true
    // Preact runs this effect's cleanup only after the paint that follows a sign-out, so a read
    // that ends in between goes by its session too, and puts no wallet's secret back.
    const live = () => current && currentSession.value?.session === session.session
    const set = (secret: string, state: SummaryState) => {
      if (live()) recordWalletSummary(secret, state)
    }

    if (lastSession !== session) {
      lastSession = session
      walletSummaries.value = new Map()
    }

    const list = secrets.split('\n').filter(Boolean)

    void mapWithConcurrency(list, summaryConcurrency, async (secret) => {
      if (!live()) return

      // A wallet read before shows that read until the next lands, so its row keeps its place.
      if (walletSummaries.value.get(secret)?.kind !== 'read') set(secret, { kind: 'reading' })

      try {
        const { walletId, me, events, skipped } = await readEvents(secret, session)

        // The list's copy went with the session, and without it the wallet these events build
        // would be read unchecked.
        if (!live()) return

        const kept = keptWallet(secret)
        const wallet = { portal: portalOrigin(), walletId }
        const summary = await summarizeWallet(events, wallet, me, kept, skipped)

        set(secret, { kind: 'read', summary })
      } catch (caught) {
        set(secret, { kind: 'failed', message: errorMessage(caught) })
      }
    })

    return () => {
      current = false
    }
  }, [secrets, session])

  return walletSummaries.value
}
