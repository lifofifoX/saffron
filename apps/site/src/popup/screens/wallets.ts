import { clean, formatBitcoin } from '../../format'
import { icon } from '../../icons'
import { balanceOf } from '../../sample/holdings'
import type { Wallet } from '../../sample/wallets'
import type { State } from '../state'
import { iconButton, press, screenHeader } from './parts'
import { sheet } from './sheets'

function walletOptions(state: State, each: Wallet, hasChildren: boolean): string {
  const onlyWallet = state.walletOrder.length <= 1
  const removeReason = hasChildren
    ? 'Remove its miniscript wallets first'
    : onlyWallet
      ? 'Keep at least one wallet'
      : ''

  return `
    <div class="popup-menu row" role="menu">
      ${
        each.miniscript
          ? `<button ${press('details', each.id)} role="menuitem">${icon('info', 14)}<span>Details</span></button>`
          : ''
      }
      <button ${press('startRenameWallet', each.id)} role="menuitem">${icon('pencil', 14)}<span>Rename</span></button>
      ${
        !each.miniscript
          ? `<button type="button" role="menuitem" disabled>${icon('key', 14)}<span>Show recovery phrase<small>Sample wallet</small></span></button>`
          : ''
      }
      <button ${press('sheet', `remove-wallet:${each.id}`)} role="menuitem" class="danger"${removeReason ? ' disabled' : ''}>
        ${icon('trash', 14)}
        <span>Remove wallet${removeReason ? `<small>${removeReason}</small>` : ''}</span>
      </button>
    </div>`
}

function walletRow(state: State, each: Wallet, hasChildren: boolean): string {
  const menuKey = `wallet:${each.id}`
  const renaming = state.renamingWallet === each.id
  const hasSubtitle = each.fingerprint !== null

  return `
    <div class="popup-wallet-item">
      <div class="popup-wallet ${hasSubtitle ? 'tall' : ''}" data-current="${each.id === state.walletId}">
        ${
          renaming
            ? `<div class="popup-wallet-rename"><input class="popup-inline" data-inline="wallet-name" value="${clean(each.name)}" maxLength="40" aria-label="Wallet name" spellcheck="false"></div>`
            : `<button ${press('wallet', each.id)}>
                <span class="popup-wallet-name">
                  <b>${clean(each.name)}</b>
                  ${each.fingerprint ? `<code title="Master key fingerprint">${each.fingerprint}</code>` : ''}
                </span>
                <span class="popup-wallet-total">${formatBitcoin(balanceOf(each).total)}<small>BTC</small></span>
              </button>`
        }
        ${iconButton(`Options for ${each.name}`, 'more', 'menu', menuKey)}
      </div>
      ${state.menu === menuKey ? walletOptions(state, each, hasChildren) : ''}
    </div>`
}

// Each recovery phrase's wallet, with the miniscript wallets it signs for under it.
function family(state: State, listed: Wallet[], each: Wallet): string {
  const children = listed.filter(({ miniscript }) => miniscript?.parent === each.id)

  return `
    <li>
      ${walletRow(state, each, children.length > 0)}
      <ul>
        ${children.map((child) => `<li>${walletRow(state, child, false)}</li>`).join('')}
        <li><span class="popup-add">${icon('plus', 12)}Add miniscript wallet</span></li>
      </ul>
    </li>`
}

export function wallets(state: State, wallet: Wallet): string {
  const listed = state.walletOrder.map((id) => state.wallets[id])

  return `
    ${screenHeader('Wallets', wallet)}
    <main class="popup-main">
      <section>
        <header class="popup-source">${icon('phrase', 15)}<h2>Recovery phrases</h2></header>
        <ul class="popup-group popup-family">
          ${listed
            .filter(({ miniscript }) => !miniscript)
            .map((each) => family(state, listed, each))
            .join('')}
        </ul>
      </section>
    </main>
    ${state.menu ? '<div class="popup-veil" data-do="close" data-argument=""></div>' : ''}
    ${sheet(state, wallet)}
    <footer class="popup-foot">
      <button class="popup-button" type="button" aria-disabled="true">${icon('plus', 16)}Add wallet</button>
    </footer>`
}
