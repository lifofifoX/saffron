import { formatBitcoin } from '../../format'
import { icon } from '../../icons'
import { balanceOf, hasPendingActivity } from '../../sample/holdings'
import type { Wallet } from '../../sample/wallets'
import type { State } from '../state'
import { activity, coins, inscriptionsTab } from './lists'
import { menu } from './menu'
import { amountDisplay, press, type SegmentTab, segmentedTabs, walletHeader } from './parts'
import { sheet } from './sheets'

function tabBody(state: State, wallet: Wallet, tab: State['tab']): string {
  if (tab === 'coins') return coins(state, wallet)
  if (tab === 'inscriptions') return inscriptionsTab(state, wallet)

  return activity(wallet)
}

export function home(state: State, wallet: Wallet): string {
  const { available, pending, kept, total } = balanceOf(wallet)
  const offered: State['tab'][] = wallet.inscriptions.length
    ? ['activity', 'coins', 'inscriptions']
    : ['activity', 'coins']
  const shown = offered.includes(state.tab) ? state.tab : 'activity'
  const waiting = hasPendingActivity(wallet)

  const tabs: SegmentTab[] = offered.map((value) => ({
    value,
    label: value === 'activity' ? 'Activity' : value === 'coins' ? 'Coins' : 'Inscriptions',
    ...(value === 'activity' && waiting
      ? { mark: '<span class="popup-waiting-dot" aria-hidden="true"></span>' }
      : {}),
  }))

  const parts: string[] = []

  if (available !== total) {
    parts.push(
      `<div><dt><i class="payment"></i>Available</dt><dd>${formatBitcoin(available)}</dd></div>`,
    )

    if (pending > 0) {
      parts.push(
        `<div><dt><i class="pending"></i>Pending</dt><dd class="waits">${formatBitcoin(pending)}</dd></div>`,
      )
    }

    if (kept > 0) {
      parts.push(`<div><dt><i class="kept"></i>Protected</dt><dd>${formatBitcoin(kept)}</dd></div>`)
    }
  }

  return `
    <header class="popup-chrome">
      ${walletHeader(wallet)}
    </header>
    <main class="popup-main">
      <section class="popup-group popup-balance" aria-label="Balance">
        <div class="popup-balance-head">
          <h2>Total balance</h2>
          ${amountDisplay(total)}
        </div>
        ${parts.length > 0 ? `<dl>${parts.join('')}</dl>` : ''}
      </section>
      <div>
        ${segmentedTabs('home', 'tab', tabs, shown, 'Wallet contents')}
        <div class="popup-panel">${tabBody(state, wallet, shown)}</div>
      </div>
    </main>
    <footer class="popup-foot">
      <nav class="popup-pair" aria-label="Move bitcoin">
        <button class="popup-button secondary" ${press('screen', 'receive')}>${icon('down', 16)}Receive</button>
        <button class="popup-button" ${press('screen', 'send')}>${icon('up', 16)}${wallet.miniscript ? 'Propose' : 'Send'}</button>
      </nav>
    </footer>
    ${state.menu && state.menu !== 'copy' && state.menu !== 'more' ? '<div class="popup-veil" data-do="close" data-argument=""></div>' : ''}
    ${menu(state, wallet)}
    ${sheet(state, wallet)}`
}
