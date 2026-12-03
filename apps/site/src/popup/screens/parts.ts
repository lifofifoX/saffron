import { clean, formatBitcoin } from '../../format'
import { explorerArrow, type IconName, icon } from '../../icons'
import type { Wallet } from '../../sample/wallets'
import type { State } from '../state'

// What a press does: the popup reads the action and its argument off the element pressed.
export function press(action: string, argument: string | number = ''): string {
  return `type="button" data-do="${action}" data-argument="${clean(String(argument))}"`
}

export function iconButton(
  label: string,
  name: IconName,
  action: string,
  argument: string | number = '',
  extra = '',
): string {
  return `<button class="popup-icon" ${press(action, argument)} aria-label="${clean(label)}" title="${clean(label)}"${extra}>${icon(name)}</button>`
}

export function walletHeader(
  wallet: Wallet,
  options: { mode?: 'full' | 'minimal'; showCopyAddress?: boolean; bordered?: boolean } = {},
): string {
  const { mode = 'full', showCopyAddress = true, bordered = false } = options
  const walletTitle = wallet.fingerprint ? `${wallet.name} (${wallet.fingerprint})` : wallet.name
  const borderClass = bordered ? ' bordered' : ''

  if (mode === 'minimal') {
    return `
      <div class="popup-top minimal${borderClass}">
        <img src="assets/saffron.png" alt="" width="24" height="24">
        <span class="popup-top-name" title="${clean(walletTitle)}">${clean(wallet.name)}</span>
      </div>`
  }

  return `
    <div class="popup-top${borderClass}">
      <button class="popup-opener" ${press('screen', 'wallets')} title="${clean(walletTitle)}">
        <img src="assets/saffron.png" alt="" width="24" height="24"><b>${clean(wallet.name)}</b>${icon('chevron', 14)}
      </button>
      ${wallet.miniscript ? iconButton('Wallet details', 'info', 'details', wallet.id) : ''}
      <span class="popup-space"></span>
      ${showCopyAddress ? iconButton('Copy address', 'copy', 'menu', 'copy', ' data-hover-menu="copy"') : ''}
      ${iconButton('Lock', 'lock', 'screen', 'locked')}
      ${iconButton('More', 'more', 'menu', 'more')}
    </div>`
}

export function screenHeader(
  title: string,
  wallet: Wallet,
  options: {
    back?: boolean
    walletBar?: 'full' | 'minimal' | false
    showCopyAddress?: boolean
  } = {},
): string {
  const { back = true, walletBar = false, showCopyAddress = true } = options

  if (walletBar) {
    return `
      <header class="popup-chrome">
        ${walletHeader(wallet, { mode: walletBar, showCopyAddress, bordered: true })}
        <div class="popup-subbar">
          ${back ? iconButton('Back', 'back', 'back') : ''}
          <h1>${clean(title)}</h1>
        </div>
      </header>`
  }

  return `
    <header class="popup-bar">
      ${back ? iconButton('Back', 'back', 'back') : ''}
      <h1>${clean(title)}</h1>
    </header>`
}

export type SegmentTab = {
  value: string
  label: string
  count?: number
  icon?: string
  mark?: string
}

export function segmentedTabs(
  id: string,
  action: string,
  tabs: SegmentTab[],
  selected: string,
  ariaLabel: string,
): string {
  const activeIndex = Math.max(
    0,
    tabs.findIndex((tab) => tab.value === selected),
  )
  const thumbWidth = `calc((100% - 6px) / ${tabs.length})`

  return `
    <div class="popup-track popup-tabs" role="tablist" aria-label="${clean(ariaLabel)}" data-tabs="${id}" data-active="${activeIndex}">
      <span class="popup-thumb" aria-hidden="true" style="width:${thumbWidth};transform:translateX(${activeIndex * 100}%)"></span>
      ${tabs
        .map((tab) => {
          const active = tab.value === selected
          const inner = tab.mark
            ? `<span class="popup-tab-marked">${tab.label}<span class="popup-tab-mark">${tab.mark}</span></span>`
            : tab.count !== undefined
              ? `<span class="popup-tab-counted"><span>${tab.label}</span> <b>${tab.count.toLocaleString('en-US')}</b></span>`
              : tab.label

          return `
            <button class="popup-seg" ${press(action, tab.value)} role="tab" aria-selected="${active}" tabindex="${active ? 0 : -1}">
              ${tab.icon ?? ''}${inner}
            </button>`
        })
        .join('')}
    </div>`
}

export function amountDisplay(sats: number): string {
  const shown = formatBitcoin(sats)
  const size = shown.length <= 11 ? 'short' : shown.length <= 14 ? 'long' : 'longest'

  return `<span class="popup-total ${size}">${shown}<span>BTC</span></span>`
}

export function facts(rows: [name: string, value: string][]): string {
  return `<dl class="popup-facts">${rows
    .map(([name, value]) => `<div><dt>${name}</dt><dd>${value}</dd></div>`)
    .join('')}</dl>`
}

export function copyIcon(state: State, key: string, label: string): string {
  const copied = state.copied === key

  return `<button class="popup-copy ${copied ? 'copied' : ''}" ${press('reply', key)} aria-label="${copied ? 'Copied' : clean(label)}" title="${clean(label)}">${icon(copied ? 'check' : 'copy', 14)}</button>`
}

export function explorerLink(text: string, withArrow = true): string {
  return `<a class="popup-explorer" href="#" title="Open on mempool.space">${text}${withArrow ? explorerArrow() : ''}</a>`
}

export function explorerIconLink(): string {
  return `<a class="popup-copy" href="#" aria-label="Open on mempool.space" title="Open on mempool.space">${icon('arrowUpRight', 14)}</a>`
}

export function mark(direction: 'received' | 'sent' | 'moved', size = 16): string {
  const glyph: IconName = direction === 'received' ? 'down' : direction === 'moved' ? 'swap' : 'up'

  return `<span class="popup-mark ${direction === 'received' ? 'in' : ''}">${icon(glyph, size)}</span>`
}

export function tile(tone: 'bitcoin' | 'ordinals', inside: string): string {
  return `<span class="popup-tile ${tone}">${inside}</span>`
}

export function badge(name: string, tone = ''): string {
  return `<span class="popup-badge ${tone}">${name}</span>`
}

export function checkbox(checked: boolean, label: string): string {
  return `<span class="popup-checkbox ${checked ? 'checked' : ''}" role="checkbox" aria-checked="${checked}" aria-label="${clean(label)}"></span>`
}

// Mirrors packages/ui ScriptText: key names bold bright, thresholds/timelocks accent, commas spaced.
export function scriptText(script: string, keyNames: readonly string[]): string {
  const names = keyNames
    .filter((name) => name !== '')
    .sort((first, second) => second.length - first.length)
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const named = names.length > 0 ? [`(${names.join('|')})(?![A-Za-z0-9_(:])`] : []
  const pattern = new RegExp(
    [...named, '[A-Za-z_][A-Za-z0-9_]*', '\\d+', '[^A-Za-z0-9_]'].join('|'),
    'g',
  )

  const tokens = [...script.matchAll(pattern)].map(([text, matchedName]) => {
    if (matchedName !== undefined) return `<b>${clean(text)}</b>`
    if (/^\d+$/.test(text)) return `<span class="num">${text}</span>`
    if (text === ',') return '<span class="comma">,</span><wbr>'

    return clean(text)
  })

  return `<p class="popup-group popup-script">${tokens.join('')}</p>`
}
