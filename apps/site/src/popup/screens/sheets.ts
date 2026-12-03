import {
  clean,
  formatBitcoin,
  formatDateTime,
  formatFeeRate,
  shortAddress,
  shortOutpoint,
  shortTransaction,
  signed,
} from '../../format'
import { icon } from '../../icons'
import { listedCoins } from '../../sample/holdings'
import { picture } from '../../sample/inscriptions'
import { type ActivityEntry, tip, type Wallet, type WalletId } from '../../sample/wallets'
import type { State } from '../state'
import { activityDirectionOf, activityLabels, coinRowContent } from './lists'
import {
  badge,
  copyIcon,
  explorerIconLink,
  explorerLink,
  facts,
  iconButton,
  mark,
  press,
  scriptText,
  tile,
} from './parts'

function heading(lead: string, amount: string, tone: string, under: string, aside = ''): string {
  return `
    <div class="popup-heading">
      ${lead}
      <div>
        <h2 class="${tone}"><span class="popup-heading-digits">${amount}</span>${aside}</h2>
        ${under}
      </div>
    </div>`
}

function activitySheet(state: State, entry: ActivityEntry): string {
  const direction = activityDirectionOf(entry)
  const received = direction === 'received'
  const label = activityLabels[direction]
  const transaction = `
    <span class="popup-txid-cell" title="${entry.id}">${explorerLink(shortTransaction(entry.id), false)}</span>
    <span class="popup-fact-icons">${copyIcon(state, `fact:tx:${entry.id}`, 'Copy transaction ID')}${explorerIconLink()}</span>`

  const rows: [string, string][] = entry.confirmed
    ? [
        [
          'Block',
          `<span class="popup-fact-strong">${entry.confirmed.block.toLocaleString('en-US')}</span>`,
        ],
        ['Confirmations', (tip - entry.confirmed.block + 1).toLocaleString('en-US')],
        ['Time', formatDateTime(entry.confirmed.time)],
        ['Transaction', transaction],
      ]
    : [
        ['Status', '<span class="waits">Pending</span>'],
        ...(entry.bump
          ? [['Fee rate', formatFeeRate(entry.bump.feeRate)] as [string, string]]
          : []),
        ['Transaction', transaction],
      ]

  const bumpControls =
    !entry.confirmed && entry.bump
      ? `
        <p class="popup-bump-note">A higher fee gets this ${entry.bump.cancellable ? 'send' : 'transaction'} into a block sooner.</p>
        <div class="popup-pair">
          <button class="popup-button secondary" ${press('openBump', `cancel:${entry.id}`)}>Cancel send</button>
          <button class="popup-button" ${press('openBump', `speed-up:${entry.id}`)}>Speed up</button>
        </div>`
      : ''

  return `
    ${heading(mark(direction, 20), signed(entry.sats), received ? 'in' : '', `<small>${label}</small>`)}
    ${facts(rows)}
    ${bumpControls}`
}

function coinSheet(state: State, wallet: Wallet, outpoint: string): string {
  const entry = listedCoins(wallet, true).find((each) => each.key === outpoint)

  if (!entry) return ''

  const [txid = '', outputText = '0'] = outpoint.split(':')
  const output = Number(outputText)
  const notes: string[] = []

  if (entry.kind === 'inscription') notes.push('<small class="kept">Protected</small>')
  if (entry.pending) notes.push('<small class="waits">Pending</small>')

  const labelCell = state.editingCoinLabel
    ? `<input class="popup-inline" data-inline="coin-label" value="${clean(entry.label ?? '')}" maxLength="80" placeholder="Where it came from, what it's for" aria-label="Coin label" spellcheck="false">`
    : entry.label
      ? `<button class="popup-label-value" ${press('startCoinLabel')}>${clean(entry.label)}</button><button class="popup-label-remove" ${press('removeCoinLabel')} aria-label="Remove label" title="Remove label">${icon('close', 14)}</button>`
      : `<button class="popup-label-add" ${press('startCoinLabel')}>Add label</button>`

  const rows: [string, string][] = [
    [
      'Address',
      `<code title="${entry.address}">${shortAddress(entry.address)}</code>${copyIcon(state, `fact:addr:${outpoint}`, 'Copy address')}`,
    ],
    ['Outpoint', `<code>${explorerLink(shortOutpoint(txid, output))}</code>`],
    ...(entry.inscription
      ? [
          [
            'Inscriptions',
            `<button class="popup-number" ${press('inscription', entry.inscription.id)}>#${entry.inscription.number}</button>`,
          ] as [string, string],
        ]
      : []),
    ['Label', labelCell],
  ]

  const square = entry.inscription
    ? tile('ordinals', picture(entry.inscription))
    : tile('bitcoin', icon('bitcoin', 22))
  const lockable = entry.kind === 'payment'

  return `
    ${heading(
      square,
      formatBitcoin(entry.sats),
      '',
      notes.length ? `<span class="popup-sheet-notes">${notes.join('')}</span>` : '',
      entry.locked ? `<span class="popup-locked" title="Locked">${icon('lock', 16)}</span>` : '',
    )}
    ${facts(rows)}
    ${lockable ? `<button class="popup-button secondary" ${press('lock')}>${entry.locked ? 'Unlock coin' : 'Lock coin'}</button>` : ''}`
}

function pickConfirmSheet(wallet: Wallet, outpoint: string): string {
  const entry = listedCoins(wallet, true).find((each) => each.key === outpoint)

  if (!entry) return ''

  const title = entry.protected ? 'Spend a protected coin?' : 'Spend a pending coin?'
  const reasons: string[] = []

  if (entry.kind === 'inscription') {
    reasons.push("It's on your protected address, which Saffron never spends by default.")
  }

  if (entry.locked) {
    reasons.push('You locked it.')
  }

  const spendingNote = entry.inscription
    ? 'Spending it can send its inscriptions to the recipient.'
    : entry.pending
      ? 'If it holds inscriptions, spending it can send them to the recipient or to the fee.'
      : 'ord reports no inscriptions on it.'

  return `
    <h2 class="popup-sheet-title">${title}</h2>
    <div class="popup-kept-body">
      <div class="popup-kept-preview">${coinRowContent(entry, true)}</div>
      ${entry.inscription ? `<p class="popup-kept-tags">#${entry.inscription.number}</p>` : ''}
      ${reasons.length ? `<p>${reasons.join(' ')}</p>` : ''}
      ${entry.pending ? "<p>It isn't confirmed yet, so ord can't say what it holds.</p>" : ''}
      ${entry.inscription ? '<p>ord reports 1 inscription on it, listed above.</p>' : ''}
      <p class="${entry.inscription || entry.pending ? 'waits' : 'popup-muted-copy'}">${spendingNote}</p>
    </div>
    <div class="popup-pair">
      <button class="popup-button secondary" ${press('close')}>Cancel</button>
      <button class="popup-button" ${press('confirmPick', outpoint)}>Spend this coin</button>
    </div>`
}

function detailsHeader(title: string): string {
  return `
    <div class="popup-sheet-bar">
      <h2 class="popup-sheet-title">${title}</h2>
      ${iconButton('Close', 'close', 'close')}
    </div>`
}

function detailsKeysSheet(state: State, wallet: Wallet): string {
  const details = wallet.miniscript

  if (!details) return ''

  const signer = state.wallets[details.parent].name

  return `
    ${detailsHeader(`Keys (${details.cosigners.length})`)}
    <div class="popup-sheet-scroll">
      <ul class="popup-group popup-keys">
        ${details.cosigners
          .map(
            ({ name, own, key }) => `
              <li>
                <div class="popup-key-top">
                  <b>${clean(name)}${own ? badge(clean(signer), 'accent') : ''}</b>
                  ${copyIcon(state, `key:${name}`, `Copy ${name} public key`)}
                </div>
                <code>${key}</code>
              </li>`,
          )
          .join('')}
      </ul>
      <p class="popup-hint">Cosigners name the keys in the portal. Saffron shows the names from when the wallet was saved here, and Save to Saffron in the portal brings newer ones.</p>
      <button class="popup-button secondary" ${press('jumpPortal')}>Edit in portal${icon('arrowUpRight', 14)}</button>
    </div>`
}

function detailsScriptSheet(state: State, wallet: Wallet): string {
  const details = wallet.miniscript

  if (!details) return ''

  const names = details.cosigners.map(({ name }) => name)
  const copied = state.copied === 'descriptor'

  return `
    ${detailsHeader('Script & descriptor')}
    <div class="popup-sheet-scroll">
      ${scriptText(details.script, names)}
      <div class="popup-group popup-facts-card">
        ${facts([
          ['Script type', `<span class="popup-fact-strong">${details.scriptType}</span>`],
          ['Checksum', `<code class="popup-fact-strong">${details.checksum}</code>`],
        ])}
      </div>
      <button class="popup-button ${copied ? 'replied' : ''}" ${press('reply', 'descriptor')}>
        ${copied ? `<span class="popup-tick-draw">${icon('check', 16)}</span>Copied` : 'Copy descriptor'}
      </button>
    </div>`
}

function detailsBackupSheet(state: State, wallet: Wallet): string {
  const details = wallet.miniscript

  if (!details) return ''

  const copiedBackup = state.copied === 'backup-file'
  const copiedInscription = state.copied === 'backup-inscription'

  return `
    ${detailsHeader('Backup')}
    <div class="popup-sheet-scroll">
      <section class="popup-group popup-backup-card">
        <div class="popup-backup-head">
          <h3>Backup file</h3>
          ${badge('Saved', 'success')}
        </div>
        <p class="popup-hint">Keep the backup file with your recovery phrase.</p>
        <div>
          <button class="popup-button secondary small ${copiedBackup ? 'replied' : ''}" ${press('reply', 'backup-file')}>
            ${copiedBackup ? `${icon('check', 14)}Saved copy` : `${icon('download', 14)}Download backup`}
          </button>
        </div>
      </section>
      <section class="popup-group popup-backup-card">
        <div class="popup-backup-head">
          <h3>On chain</h3>
          ${badge('Inscribed', 'success')}
        </div>
        <p class="popup-hint">Inscribed in <code class="popup-inline-code">${details.onChainBackup.slice(0, 12)}…</code>, where each cosigner's key alone finds and opens it through this wallet's portal.</p>
        <div>
          <button class="popup-button secondary small ${copiedInscription ? 'replied' : ''}" ${press('reply', 'backup-inscription')}>
            ${copiedInscription ? `${icon('check', 14)}Copied` : 'Copy inscription ID'}
          </button>
        </div>
      </section>
    </div>`
}

function unlockPasswordSheet(state: State): string {
  const title = state.hasPassword ? 'Change password' : 'Set password'

  return `
    <h2 class="popup-sheet-title">${title}</h2>
    <label class="popup-field">
      <span>${state.hasPassword ? 'New password' : 'Password'}</span>
      <input type="password" data-field="password" value="${clean(state.passwordDraft)}" placeholder="Demo password (kept in page memory)" autocomplete="off">
    </label>
    <div class="popup-pair">
      <button class="popup-button secondary" ${press('close')}>Cancel</button>
      <button class="popup-button" ${press('savePassword')} data-password-ready${state.passwordDraft.trim() ? '' : ' disabled aria-disabled="true"'}>${title}</button>
    </div>`
}

function removePasswordSheet(): string {
  return `
    <h2 class="popup-sheet-title">Remove password?</h2>
    <p class="popup-sheet-copy">Your passkey stays active to unlock Saffron.</p>
    <div class="popup-pair">
      <button class="popup-button secondary" ${press('close')}>Cancel</button>
      <button class="popup-button danger-fill" ${press('removePassword')}>Remove</button>
    </div>`
}

function resetSheet(): string {
  return `
    <h2 class="popup-sheet-title">Reset Saffron?</h2>
    <p class="popup-sheet-copy">Removes every wallet from this browser. Only recovery phrases, private keys and backup files bring them back.</p>
    <div class="popup-pair">
      <button class="popup-button secondary" ${press('close')}>Cancel</button>
      <button class="popup-button danger-fill" ${press('resetDemo')}>Reset</button>
    </div>`
}

function removeWalletSheet(state: State, id: WalletId): string {
  const target = state.wallets[id]
  const note = target.miniscript
    ? 'Only its descriptor or backup file can add it back.'
    : 'Only its recovery phrase or private key can add it back.'

  return `
    <h2 class="popup-sheet-title">Remove ${clean(target.name)}?</h2>
    <p class="popup-sheet-copy">${note}</p>
    <div class="popup-pair">
      <button class="popup-button secondary" ${press('close')}>Cancel</button>
      <button class="popup-button danger-fill" ${press('confirmRemoveWallet', id)}>Remove</button>
    </div>`
}

export function sheet(state: State, wallet: Wallet): string {
  if (!state.sheet) return ''

  const { kind, key } = state.sheet
  let inside = ''

  if (kind === 'activity') {
    const entry = wallet.activity.find((item) => item.id === key)

    if (entry) inside = activitySheet(state, entry)
  } else if (kind === 'coin') {
    inside = coinSheet(state, wallet, key)
  } else if (kind === 'pick-confirm') {
    inside = pickConfirmSheet(wallet, key)
  } else if (kind === 'details-keys') {
    inside = detailsKeysSheet(state, wallet)
  } else if (kind === 'details-script') {
    inside = detailsScriptSheet(state, wallet)
  } else if (kind === 'details-backup') {
    inside = detailsBackupSheet(state, wallet)
  } else if (kind === 'unlock-password') {
    inside = unlockPasswordSheet(state)
  } else if (kind === 'remove-password') {
    inside = removePasswordSheet()
  } else if (kind === 'reset') {
    inside = resetSheet()
  } else if (kind === 'remove-wallet' && (key === 'savings' || key === 'treasury')) {
    inside = removeWalletSheet(state, key)
  }

  if (!inside) return ''

  return `
    <div class="popup-scrim"></div>
    <div class="popup-sheet" role="dialog" aria-modal="true"><span class="popup-grab"></span>${inside}</div>`
}
