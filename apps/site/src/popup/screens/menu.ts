import { icon } from '../../icons'
import { laneAddress } from '../../sample/holdings'
import { type LaneName, lanes, type Wallet } from '../../sample/wallets'
import type { State } from '../state'
import { press, tile } from './parts'

function copyRow(state: State, wallet: Wallet, lane: LaneName, name: string): string {
  const address = laneAddress(wallet, lane)
  const key = `menu:${name}`
  const copied = state.copied === key
  const { tone, mark } = lanes[lane]
  const value = `<code><span>${address.slice(0, -8)}</span><span>${address.slice(-8)}</span></code>`

  return `
    <button ${press('reply', key)} role="menuitem" class="${copied ? `replied ${tone}` : ''}">
      ${copied ? `<span class="popup-wash ${tone}" aria-hidden="true"></span>` : ''}
      ${tile(tone, icon(mark))}<span class="popup-row-text"><b>${name}</b>${value}</span>
      <span class="popup-copy-mark ${copied ? 'drawn' : ''}">${icon(copied ? 'check' : 'copy', 14)}</span>
    </button>`
}

function copyRows(state: State, wallet: Wallet): string[] {
  if (wallet.lanes.length === 1) return [copyRow(state, wallet, 'bitcoin', 'Address')]

  return [
    copyRow(state, wallet, 'protected', 'Protected'),
    copyRow(state, wallet, 'bitcoin', 'Bitcoin'),
  ]
}

export function menu(state: State, wallet: Wallet): string {
  if (state.menu !== 'copy' && state.menu !== 'more') return ''

  const rows =
    state.menu === 'copy'
      ? copyRows(state, wallet)
      : [
          `<button type="button" role="menuitem" disabled>${icon('sidePanel')}<span>Open in side panel<small>In Chrome extension</small></span></button>`,
          `<button ${press('screen', 'settings')} role="menuitem">${icon('settings')}Settings</button>`,
        ]

  return `
    <div class="popup-veil" data-do="close" data-argument=""></div>
    <div class="popup-menu ${state.menu}" role="menu">${rows.join('')}</div>`
}

export function sortMenuControl(
  state: State,
  menuKey: string,
  action: string,
  label: string,
  options: readonly { value: string; label: string }[],
  selected: string,
): string {
  const open = state.menu === menuKey

  return `
    <span class="popup-sort-wrap">
      <button class="popup-icon popup-sort-button" ${press('menu', menuKey)} aria-label="${label}" title="${label}" aria-haspopup="menu" aria-expanded="${open}">${icon('sort', 16)}</button>
      ${
        open
          ? `<div class="popup-menu sort" role="menu" aria-label="${label}">
              ${options
                .map(
                  (option) => `
                    <button ${press(action, option.value)} role="menuitem">
                      <span class="popup-sort-check">${option.value === selected ? icon('check', 14) : ''}</span>
                      <span>${option.label}</span>
                    </button>`,
                )
                .join('')}
            </div>`
          : ''
      }
    </span>`
}
