import { count, formatBitcoin } from '../../format'
import { icon } from '../../icons'
import { listedCoins, sortListedCoins, spendableCoins, total } from '../../sample/holdings'
import type { Wallet } from '../../sample/wallets'
import { amountOf, currentPicks } from '../plan'
import type { State } from '../state'
import { coinRowContent, coinSortOptions } from './lists'
import { menu, sortMenuControl } from './menu'
import { checkbox, press, type SegmentTab, screenHeader, segmentedTabs } from './parts'
import { sheet } from './sheets'

const sortLabelMap: Record<State['picker']['sort'], string> = {
  newest: 'Newest',
  oldest: 'Oldest',
  largest: 'Largest',
  smallest: 'Smallest',
}

function pickerStatus(
  pickedCount: number,
  pickedTotal: number,
  applied: boolean,
  available: number,
  target: number | null,
  sendMax: boolean,
): string {
  const availableText = `${formatBitcoin(available)} BTC`

  if (pickedCount > 0) {
    const hasTarget = !sendMax && target !== null && target > 0
    const short = hasTarget && pickedTotal < target
    const exact = hasTarget && pickedTotal === target

    return `
      <div class="popup-picker-status">
        <div class="popup-picker-status-row">
          <p>
            Picked: <strong class="${short || exact ? 'waits' : ''}">${formatBitcoin(pickedTotal)}</strong>${hasTarget ? ` / ${formatBitcoin(target)} BTC` : ' BTC'}${sendMax ? ' (Max)' : ''}
          </p>
          <button class="popup-clear" ${press('clearPicks')}>Clear</button>
        </div>
        ${short ? `<p class="popup-picker-warn">Short by ${formatBitcoin(target - pickedTotal)} BTC plus fee.</p>` : ''}
        ${exact ? '<p class="popup-picker-warn">Pick more to cover the network fee.</p>' : ''}
      </div>`
  }

  if (!applied && !sendMax && (target === null || target === 0)) {
    return `<p class="popup-picker-avail">Available: ${availableText}</p>`
  }

  const heading = applied
    ? 'Automatic selection'
    : sendMax
      ? 'Sending Max'
      : `Sending ${formatBitcoin(target ?? 0)} BTC`

  return `
    <div class="popup-picker-status-row">
      <p class="${applied ? 'popup-picker-auto' : ''}">${heading}</p>
      <p class="popup-picker-faint">${availableText} available</p>
    </div>`
}

export function chooseCoins(state: State, wallet: Wallet): string {
  const all = listedCoins(wallet, true)
  const applied = currentPicks(wallet, state.draft.picks) !== null
  const picks = currentPicks(wallet, state.picker.picks) ?? []
  const pickedSet = new Set(picks)
  const availableCoins = all.filter((entry) => !entry.protected)
  const protectedCoins = all.filter((entry) => entry.protected)
  const grouped = protectedCoins.length > 0
  const group = grouped ? state.picker.group : 'available'
  const visible = sortListedCoins(
    grouped ? (group === 'available' ? availableCoins : protectedCoins) : all,
    state.picker.sort,
  )

  const availablePicked = availableCoins.some((entry) => pickedSet.has(entry.key))
  const protectedPicked = protectedCoins.some((entry) => pickedSet.has(entry.key))
  const pickedTotal = total(all.filter((entry) => pickedSet.has(entry.key)))
  const targetSats = state.draft.max ? null : amountOf(state.draft) || null
  const availableSats = total(spendableCoins(wallet))

  const tabs: SegmentTab[] = [
    {
      value: 'available',
      label: 'Available',
      count: availableCoins.length,
      icon: availablePicked
        ? `<span class="popup-tab-check">${icon('check', 12)}</span>`
        : '<i class="payment"></i>',
    },
    {
      value: 'protected',
      label: 'Protected',
      count: protectedCoins.length,
      icon: protectedPicked
        ? `<span class="popup-tab-check">${icon('check', 12)}</span>`
        : '<i class="kept"></i>',
    },
  ]

  const applyLabel =
    picks.length > 0
      ? `Use ${count(picks.length, 'coin')}`
      : applied
        ? 'Use automatic selection'
        : 'Choose coins to use'

  const disabled = picks.length === 0 && !applied

  return `
    ${screenHeader('Choose coins', wallet, { walletBar: 'full' })}
    <main class="popup-main popup-picker-main">
      <div class="popup-picker-sticky">
        ${grouped ? segmentedTabs('picker', 'pickerGroup', tabs, group, 'Coins to show') : ''}
        <div class="popup-picker-subbar">
          <span>${grouped ? (group === 'protected' ? 'Kept out of automatic sends' : `${sortLabelMap[state.picker.sort]} first`) : count(all.length, 'coin')}</span>
          ${
            visible.length > 1
              ? sortMenuControl(
                  state,
                  'sort-picker',
                  'pickerSort',
                  'Sort coins',
                  coinSortOptions,
                  state.picker.sort,
                )
              : ''
          }
        </div>
      </div>
      ${
        visible.length === 0
          ? '<p class="popup-empty">No available coins yet.</p>'
          : `<ul class="popup-list" aria-label="Coins to spend">
              ${visible
                .map((entry) => {
                  const picked = pickedSet.has(entry.key)

                  return `
                    <li>
                      <button class="popup-row popup-pick-row ${picked ? 'picked' : ''}" ${press('togglePick', entry.key)}>
                        ${checkbox(picked, `Pick coin ${entry.key}`)}
                        ${coinRowContent(entry, true)}
                      </button>
                    </li>`
                })
                .join('')}
            </ul>`
      }
    </main>
    <footer class="popup-foot">
      ${pickerStatus(picks.length, pickedTotal, applied, availableSats, targetSats, state.draft.max)}
      <button class="popup-button" ${press('applyPicks')}${disabled ? ' disabled aria-disabled="true"' : ''}>${applyLabel}</button>
    </footer>
    ${state.menu && state.menu !== 'copy' && state.menu !== 'more' ? '<div class="popup-veil" data-do="close" data-argument=""></div>' : ''}
    ${menu(state, wallet)}
    ${sheet(state, wallet)}`
}
