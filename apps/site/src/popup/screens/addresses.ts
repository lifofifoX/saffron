import { present } from '../../checks'
import { count, formatBitcoin, shortAddress } from '../../format'
import { icon } from '../../icons'
import { paymentAddresses, protectedAddresses } from '../../sample/holdings'
import type { LaneName, Wallet } from '../../sample/wallets'
import type { State } from '../state'
import { menu } from './menu'
import { badge, copyIcon, iconButton, press, screenHeader } from './parts'

type PaymentAddress = ReturnType<typeof paymentAddresses>[number]
type ProtectedAddress = ReturnType<typeof protectedAddresses>[number]

// The payment address Receive shows is the one picked from the list, or else the newest.
export function shownPayment(state: State, wallet: Wallet) {
  const listed = paymentAddresses(wallet)
  const picked = listed.find(({ index }) => index === state.picked.bitcoin)

  return { listed, shown: picked ?? present(listed.at(-1), 'payment address') }
}

// The protected address Receive shows is the one picked from the list, or else the primary.
export function shownProtected(state: State, wallet: Wallet) {
  const listed = protectedAddresses(wallet)
  const picked = listed.find(({ index }) => index === state.picked.protected)
  const primary = listed.find((entry) => entry.primary)

  return { listed, shown: picked ?? present(primary, 'primary address') }
}

type ListedRow = {
  lane: LaneName
  entry: { index: number; address: string }
  shown: boolean
  place: number
  title: string
  under: string
  amount?: string
  end?: string // after the copy mark, inside the row
  menu?: string // under the row
}

// A row of a page of addresses: a press shows it on Receive, and the mark at its end copies it.
function listedRow(state: State, row: ListedRow): string {
  const { lane, entry, shown, place, title, under, amount = '', end = '', menu: rowMenu = '' } = row

  return `
    <li>
      <div class="popup-listed" data-shown="${shown}">
        <button ${press('pick', `${lane}:${entry.index}`)}${shown ? ' aria-current="true"' : ''}>
          <span class="popup-listed-place">${place}</span>
          <span class="popup-row-text">
            <span class="popup-row-title"><code title="${entry.address}">${shortAddress(entry.address)}</code>${title}</span>
            ${under}
          </span>
          ${amount}
        </button>
        ${copyIcon(state, `listed:${lane}:${entry.index}`, `Copy address ${place}`)}
        ${end}
      </div>
      ${rowMenu}
    </li>`
}

function holdingOf({ coins, used }: PaymentAddress): string {
  if (coins) return `<small><i class="payment"></i>${count(coins, 'coin')}</small>`

  return used
    ? '<small class="waits"><i class="used"></i>Used</small>'
    : '<small><i class="unused"></i>Unused</small>'
}

export function bitcoinAddresses(state: State, wallet: Wallet): string {
  const { listed, shown } = shownPayment(state, wallet)
  const newest = listed.at(-1)

  return `
    ${screenHeader('Bitcoin addresses', wallet, { walletBar: 'full', showCopyAddress: false })}
    <main class="popup-main">
      <p class="popup-note">A used address still receives. A fresh one for each payment keeps them apart.</p>
      <ul class="popup-group popup-addresses">
        ${listed
          .map((entry) =>
            listedRow(state, {
              lane: 'bitcoin',
              entry,
              shown: entry === shown,
              place: entry.index + 1,
              title: entry === newest && !entry.used ? badge('Fresh', 'accent') : '',
              under: holdingOf(entry),
              amount: entry.coins
                ? `<span class="popup-amount">${formatBitcoin(entry.sats)}</span>`
                : '',
            }),
          )
          .join('')}
      </ul>
    </main>
    ${menu(state, wallet)}`
}

function option(
  action: string,
  entry: ProtectedAddress,
  name: string,
  mark: 'check' | 'trash',
  reason: string,
): string {
  return `
    <button ${press(action, entry.index)} role="menuitem"${reason ? ' disabled' : ''}>
      ${icon(mark, 14)}
      <span>${name}${reason ? `<small>${reason}</small>` : ''}</span>
    </button>`
}

function optionsOf(entry: ProtectedAddress): string {
  const kept =
    entry.index === 0 ? 'The first address stays' : entry.inscriptions ? 'Already used' : ''

  return `
    <div class="popup-menu row" role="menu">
      ${option('primary', entry, 'Make primary', 'check', entry.primary ? 'Already the primary' : '')}
      ${option('remove', entry, 'Remove', 'trash', kept)}
    </div>`
}

export function protectedAddressList(state: State, wallet: Wallet): string {
  const { listed, shown } = shownProtected(state, wallet)

  return `
    ${screenHeader('Protected addresses', wallet, { walletBar: 'full', showCopyAddress: false })}
    <main class="popup-main">
      <p class="popup-note">The primary is shared with connected sites.</p>
      <ul class="popup-group popup-addresses">
        ${listed
          .map((entry, position) => {
            const key = `address:${entry.index}`

            return listedRow(state, {
              lane: 'protected',
              entry,
              shown: entry === shown,
              place: position + 1,
              title: entry.primary ? badge('Primary', 'accent') : '',
              under: `<small>${entry.inscriptions ? count(entry.inscriptions, 'inscription') : 'Empty'}</small>`,
              end: iconButton(`Options for address ${position + 1}`, 'more', 'menu', key),
              menu: state.menu === key ? optionsOf(entry) : '',
            })
          })
          .join('')}
      </ul>
    </main>
    ${state.menu && state.menu !== 'copy' && state.menu !== 'more' ? '<div class="popup-veil" data-do="close" data-argument=""></div>' : ''}
    ${menu(state, wallet)}
    <footer class="popup-foot">
      <div><button class="popup-button secondary" ${press('add')}>New address</button></div>
    </footer>`
}
