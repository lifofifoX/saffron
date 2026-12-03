import { grouped } from '../../format'
import { icon } from '../../icons'
import { code } from '../../sample/code'
import { type LaneName, lanes, type Wallet } from '../../sample/wallets'
import type { State } from '../state'
import { shownPayment, shownProtected } from './addresses'
import { menu } from './menu'
import { badge, press, screenHeader, segmentedTabs } from './parts'

type Shown = {
  address: string
  place: number
  listed: number
  told: string // what its badge says of it
  used: boolean // a payment address that has been paid already
}

function shownOn(state: State, wallet: Wallet, lane: LaneName): Shown {
  if (lane === 'bitcoin') {
    const { listed, shown } = shownPayment(state, wallet)
    const { address, index, used } = shown

    return { address, place: index + 1, listed: listed.length, told: used ? 'Used' : '', used }
  }

  const { listed, shown } = shownProtected(state, wallet)

  return {
    address: shown.address,
    place: listed.indexOf(shown) + 1,
    listed: listed.length,
    told: listed.length > 1 && shown.primary ? 'Primary' : '',
    used: false,
  }
}

function laneDescription(wallet: Wallet, lane: LaneName): string {
  if (wallet.lanes.length === 1) return 'One address for bitcoin and inscriptions.'
  if (lane === 'protected' && wallet.miniscript) {
    return 'Saffron never spends it by default, but other wallets might.'
  }

  return lanes[lane].hint
}

export function receive(state: State, wallet: Wallet): string {
  const lane = wallet.lanes.includes(state.lane) ? state.lane : 'bitcoin'
  const fresh = lane === 'bitcoin'
  const showPlace = lane === 'bitcoin' || wallet.ordinalsChain
  const { address, place, listed, told, used } = shownOn(state, wallet, lane)
  const copied = state.copied === 'receive'

  return `
    ${screenHeader('Receive', wallet, { walletBar: 'full', showCopyAddress: false })}
    <main class="popup-main popup-receive-main">
      ${
        wallet.lanes.length > 1
          ? segmentedTabs(
              'receive',
              'lane',
              wallet.lanes.map((each) => ({ value: each, label: lanes[each].name })),
              lane,
              'Address type',
            )
          : ''
      }
      <p class="popup-about">${laneDescription(wallet, lane)}</p>
      <div class="popup-shown-address">
        <div class="popup-code-card">${code(address)}</div>
        <p class="popup-address">${grouped(address)}</p>
        ${
          showPlace
            ? `<button class="popup-opener popup-place" ${press('screen', `${lane}-addresses`)} title="${lanes[lane].name} addresses">
                <span><b>Address ${place}</b> of ${listed}</span>
                ${told ? badge(told, used ? '' : 'accent') : ''}
                ${icon('chevron', 14)}
              </button>`
            : ''
        }
        ${used ? '<p class="popup-used">This address has been used. A new payment to it can be linked to the earlier ones.</p>' : ''}
      </div>
    </main>
    <footer class="popup-foot">
      <div class="${fresh ? 'popup-pair' : ''}">
        <button class="popup-button ${copied ? 'replied' : ''}" ${press('reply', 'receive')}>${copied ? `<span class="popup-tick-draw">${icon('check', 16)}</span>Copied` : 'Copy address'}</button>
        ${fresh ? `<button class="popup-button secondary" ${press('fresh')}>New address</button>` : ''}
      </div>
    </footer>
    ${menu(state, wallet)}`
}
