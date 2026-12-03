import {
  clean,
  count,
  formatAge,
  formatBitcoin,
  inscriptionNoun,
  shortAddress,
  shortOutpoint,
  signed,
} from '../../format'
import { icon } from '../../icons'
import {
  collectionsOf,
  hiddenProtectedCount,
  type ListedCoin,
  listedCoins,
  sortListedCoins,
  spendableCoins,
} from '../../sample/holdings'
import { picture } from '../../sample/inscriptions'
import type { ActivityEntry, HeldInscription, Wallet } from '../../sample/wallets'
import type { State } from '../state'
import { sortMenuControl } from './menu'
import { mark, press, tile } from './parts'

export const coinSortOptions = [
  { value: 'newest', label: 'Newest' },
  { value: 'oldest', label: 'Oldest' },
  { value: 'largest', label: 'Largest' },
  { value: 'smallest', label: 'Smallest' },
] as const

const collectionSortOptions = [
  { value: 'value', label: 'Value' },
  { value: 'name', label: 'Name' },
  { value: 'count', label: 'Count' },
] as const

export function activityDirectionOf(entry: ActivityEntry): 'received' | 'sent' | 'moved' {
  if (entry.direction) return entry.direction
  if (entry.sats > 0) return 'received'
  if (entry.sats < 0) return 'sent'

  return 'moved'
}

export const activityLabels = { received: 'Received', sent: 'Sent', moved: 'Moved' } as const

export function activity(wallet: Wallet): string {
  if (!wallet.activity.length) return '<p class="popup-empty">No transactions yet.</p>'

  return `
    <ul class="popup-list" aria-label="Activity">
      ${wallet.activity
        .map((entry) => {
          const direction = activityDirectionOf(entry)
          const received = direction === 'received'

          return `
            <li>
              <button class="popup-row" ${press('sheet', `activity:${entry.id}`)}>
                ${mark(direction)}
                <span class="popup-row-text">
                  <b>${activityLabels[direction]}</b>
                  <small class="${entry.confirmed ? '' : 'waits'}">${entry.confirmed ? formatAge(entry.confirmed.time) : 'Pending'}</small>
                </span>
                <span class="popup-amount ${received ? 'in' : ''}">${signed(entry.sats)}</span>
              </button>
            </li>`
        })
        .join('')}
    </ul>`
}

export function coinRowContent(entry: ListedCoin, detailed = false): string {
  const notes: { text: string; tone: string; mono?: boolean }[] = []

  if (detailed && entry.coin?.role === 'change') {
    notes.push({ text: 'Change', tone: 'muted' })
  }

  if (entry.inscription && entry.label) {
    notes.push({ text: `#${entry.inscription.number}`, tone: 'ordinals' })
  }

  if (entry.pending) {
    notes.push({ text: 'Pending', tone: 'waits' })
  }

  if (entry.label && entry.kind === 'payment') {
    notes.push({ text: shortAddress(entry.address), tone: 'muted', mono: true })
  }

  const square = entry.inscription
    ? tile('ordinals', picture(entry.inscription))
    : tile('bitcoin', icon('bitcoin'))

  const title = entry.label
    ? `<b>${clean(entry.label)}</b>`
    : entry.inscription
      ? `<b>#${entry.inscription.number}</b>`
      : `<code title="${entry.address}">${shortAddress(entry.address)}</code>`

  const notesHtml = notes.length
    ? `<span class="popup-coin-notes">${notes
        .map(
          (note) =>
            `<span class="${note.tone}${note.mono ? ' mono-note' : ''}">${note.text}</span>`,
        )
        .join('')}</span>`
    : ''

  const outpointHtml = detailed
    ? `<span class="popup-coin-outpoint">${shortOutpoint(entry.coin ? entry.coin.id : entry.inscription.outpoint, entry.coin ? entry.coin.output : 0)}</span>`
    : ''

  return `
    ${square}
    <span class="popup-row-text">
      <span class="popup-row-title">${title}<span class="popup-locked" title="Locked"${entry.locked ? '' : ' hidden'}>${icon('lock', 12)}</span></span>
      ${notesHtml}
    </span>
    <span class="popup-coin-end">
      <span class="popup-amount">${formatBitcoin(entry.sats)}</span>
      ${outpointHtml}
    </span>`
}

export function coins(state: State, wallet: Wallet): string {
  const showAll = state.inscriptionAddresses === 'all'
  const all = listedCoins(wallet, showAll)
  const elsewhere = hiddenProtectedCount(wallet, showAll)
  const split = wallet.lanes.length > 1
  const group = split ? state.group : 'payment'

  if (!all.length && elsewhere === 0) {
    return '<p class="popup-empty">No coins yet.</p>'
  }

  const paymentCoins = all.filter((entry) => entry.kind === 'payment')
  const protectedCoins = all.filter((entry) => entry.kind === 'inscription')
  const filtered = split ? (group === 'payment' ? paymentCoins : protectedCoins) : all
  const sorted = sortListedCoins(filtered, state.coinSort)
  const plainCount = spendableCoins(wallet).length

  const choice = (id: State['group'], name: string, number: number) => `
    <button ${press('group', id)} aria-pressed="${id === group}">
      <i class="${id}"></i><span class="popup-heavy" data-label="${name}">${name}</span> <b>${number.toLocaleString('en-US')}</b>
    </button>`

  const empty =
    group === 'payment'
      ? 'No payment coins yet.'
      : elsewhere > 0
        ? 'Nothing on your primary protected address.'
        : 'Nothing on your protected address.'

  return `
    <div class="popup-groups">
      ${
        split
          ? `<div class="popup-group-tabs">${choice('payment', 'Payment', paymentCoins.length)}${choice('protected', 'Protected', protectedCoins.length)}</div>`
          : `<span>${count(all.length, 'coin')}</span>`
      }
      ${
        all.length > 1
          ? sortMenuControl(
              state,
              'sort-coins',
              'coinSort',
              'Sort coins',
              coinSortOptions,
              state.coinSort,
            )
          : ''
      }
    </div>
    ${
      sorted.length
        ? `<ul class="popup-list" aria-label="Coins">${sorted
            .map(
              (entry) =>
                `<li><button class="popup-row" ${press('sheet', `coin:${entry.key}`)}>${coinRowContent(entry)}</button></li>`,
            )
            .join('')}</ul>`
        : `<p class="popup-empty">${empty}</p>`
    }
    ${
      group === 'protected' && elsewhere > 0
        ? `<p class="popup-elsewhere">${elsewhere.toLocaleString('en-US')} more on your other protected addresses. Settings can list them too.</p>`
        : ''
    }
    ${
      (!split || group === 'payment') && plainCount >= 2 && !wallet.miniscript
        ? `<button class="popup-link-action" ${press('screen', 'consolidate')}>Combine coins</button>`
        : ''
    }`
}

export function tiles(members: readonly HeldInscription[]): string {
  return `
    <ul class="popup-grid" aria-label="Inscriptions">
      ${members
        .map(
          (each) => `
            <li>
              <button ${press('inscription', each.id)}>
                ${picture(each)}
                <span>#${each.number}</span>
              </button>
            </li>`,
        )
        .join('')}
    </ul>`
}

export function inscriptionsTab(state: State, wallet: Wallet): string {
  const showAll = state.inscriptionAddresses === 'all'
  const visible = wallet.inscriptions.filter(
    (entry) => showAll || entry.addressIndex === wallet.primary,
  )
  const elsewhere = hiddenProtectedCount(wallet, showAll)

  if (!visible.length) {
    return `
      <div class="popup-inscriptions-tab">
        <p class="popup-empty">${elsewhere > 0 ? 'Nothing on your primary protected address.' : 'No inscriptions yet.'}</p>
        ${
          elsewhere > 0
            ? `<p class="popup-elsewhere">${elsewhere.toLocaleString('en-US')} more on your other protected addresses. Settings can list them too.</p>`
            : ''
        }
      </div>`
  }

  if (!state.collectionsEnabled) {
    return `
      <div class="popup-inscriptions-tab">
        ${tiles(visible)}
        ${
          elsewhere > 0
            ? `<p class="popup-elsewhere">${elsewhere.toLocaleString('en-US')} more on your other protected addresses. Settings can list them too.</p>`
            : ''
        }
      </div>`
  }

  const { groups, total } = collectionsOf(visible, state.collectionSort)

  return `
    <div class="popup-inscriptions-tab">
      <div class="popup-collection-bar">
        <p class="popup-floor-line">
          Estimated floor value
          <span>${formatBitcoin(total)}</span>
          BTC
        </p>
        ${
          groups.length > 1
            ? sortMenuControl(
                state,
                'sort-collections',
                'collectionSort',
                'Sort collections',
                collectionSortOptions,
                state.collectionSort,
              )
            : ''
        }
      </div>
      <ul class="popup-list" aria-label="Collections">
        ${groups
          .map(
            (group) => `
              <li>
                <button class="popup-row" ${press('collection', group.slug)}>
                  ${tile('ordinals', picture(group.cover))}
                  <span class="popup-row-text">
                    <b>${clean(group.name)}</b>
                    <small>${group.count.toLocaleString('en-US')} ${inscriptionNoun(group.count)}</small>
                  </span>
                  <span class="popup-amount">${formatBitcoin(group.value)}</span>
                </button>
              </li>`,
          )
          .join('')}
      </ul>
      ${
        elsewhere > 0
          ? `<p class="popup-elsewhere">${elsewhere.toLocaleString('en-US')} more on your other protected addresses. Settings can list them too.</p>`
          : ''
      }
    </div>`
}
