import { formatSats, shortAddress, shortOutpoint } from '../../format'
import { addressOfProtected } from '../../sample/holdings'
import { picture } from '../../sample/inscriptions'
import type { Wallet } from '../../sample/wallets'
import { type State, shownInscription } from '../state'
import { menu } from './menu'
import { press, screenHeader } from './parts'

function detail(name: string, value: string): string {
  return `<div><dt>${name}</dt><dd>${value}</dd></div>`
}

export function inscription(state: State, wallet: Wallet): string {
  const each = shownInscription(state)
  const heldAt = addressOfProtected(wallet, each.addressIndex)

  return `
    ${screenHeader(`Inscription #${each.number}`, wallet, { walletBar: 'full' })}
    <main class="popup-main">
      <div class="popup-media">${picture(each)}</div>
      <div class="popup-badges">
        <span class="popup-badge success">Protected</span>
        <span class="popup-badge">${each.type}</span>
      </div>
      <dl class="popup-details">
        ${detail('ID', `<code class="all">${each.id}</code>`)}
        ${detail('Postage', formatSats(each.sats))}
        ${detail('Address', `<code title="${heldAt}">${shortAddress(heldAt)}</code>`)}
        ${detail('Output', `<code>${shortOutpoint(each.outpoint, 0)}</code>`)}
      </dl>
    </main>
    <footer class="popup-foot">
      <button class="popup-button" ${press('screen', 'send-inscription')}>Send inscription</button>
    </footer>
    ${menu(state, wallet)}`
}
