import { present } from '../../checks'
import { clean } from '../../format'
import { type IconName, icon } from '../../icons'
import type { Wallet } from '../../sample/wallets'
import type { State } from '../state'
import { badge, copyIcon, facts, press, screenHeader } from './parts'
import { sheet } from './sheets'

function detailRow(options: {
  iconName: IconName
  title: string
  count?: number
  detail: string
  mono?: boolean
  tone?: 'neutral' | 'success'
  sheetKind: 'details-keys' | 'details-script' | 'details-backup'
}): string {
  const { iconName, title, count, detail, mono = false, tone = 'neutral', sheetKind } = options

  return `
    <li>
      <button class="popup-detail-row" aria-label="${title}" ${press('sheet', `${sheetKind}:0`)}>
        <span class="popup-detail-tile ${tone}" aria-hidden="true">${icon(iconName, 16)}</span>
        <span class="popup-detail-text">
          <span class="popup-detail-title">
            ${title}
            ${count !== undefined ? `<span class="popup-detail-count">${count}</span>` : ''}
          </span>
          <span class="popup-detail-sub ${mono ? 'mono' : ''} ${tone}">${clean(detail)}</span>
        </span>
        <span class="popup-detail-chevron">${icon('chevronRight', 14)}</span>
      </button>
    </li>`
}

export function details(state: State, wallet: Wallet): string {
  const info = present(wallet.miniscript, 'miniscript wallet')
  const signer = state.wallets[info.parent].name
  const keysSummary = info.cosigners
    .map(({ name, own }) => (own ? `${name} (${signer})` : name))
    .join(', ')
  const backupSummary = `File saved · Inscribed (${info.onChainBackup.slice(0, 12)}…)`

  return `
    ${screenHeader(wallet.name, wallet)}
    <main class="popup-main">
      <section class="popup-part">
        <h2 class="popup-kicker">Spend paths</h2>
        <ul class="popup-paths">
          ${info.spendPaths
            .map(
              (path) => `
                <li class="popup-group popup-path">
                  <span>${clean(path.who)}</span>
                  <small>${path.when ? clean(path.when) : 'Any time'}</small>
                </li>`,
            )
            .join('')}
        </ul>
      </section>

      <div class="popup-group popup-facts-card">
        ${facts([
          ['Policy', `<span class="popup-fact-strong">${clean(info.policy)}</span>`],
          ['Script type', `<span class="popup-fact-strong">${clean(info.scriptType)}</span>`],
          ['Signs with', badge(clean(signer), 'accent')],
          [
            'Checksum',
            `<code class="popup-fact-strong">${info.checksum}</code>${copyIcon(state, 'details-descriptor', 'Copy descriptor')}`,
          ],
        ])}
      </div>

      <ul class="popup-group popup-detail-rows">
        ${detailRow({
          iconName: 'key',
          title: 'Keys',
          count: info.cosigners.length,
          detail: keysSummary,
          sheetKind: 'details-keys',
        })}
        ${detailRow({
          iconName: 'code',
          title: 'Script & descriptor',
          detail: info.script.replaceAll(/,\s*/g, ', '),
          mono: true,
          sheetKind: 'details-script',
        })}
        ${detailRow({
          iconName: 'shield',
          title: 'Backup',
          detail: backupSummary,
          tone: 'success',
          sheetKind: 'details-backup',
        })}
      </ul>
    </main>
    <footer class="popup-foot">
      <button class="popup-button secondary" ${press('jumpPortal')}>Open in portal${icon('arrowUpRight', 14)}</button>
    </footer>
    ${sheet(state, wallet)}`
}
