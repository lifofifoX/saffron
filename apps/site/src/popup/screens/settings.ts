import { clean } from '../../format'
import { icon } from '../../icons'
import { tip, type Wallet } from '../../sample/wallets'
import type { State } from '../state'
import { badge, press, screenHeader } from './parts'
import { sheet } from './sheets'

const autoLockTimes = ['1 min', '5 min', '15 min', '30 min', '1 h', '4 h', 'Never']

const themeLabels: Record<State['theme'], string> = {
  dark: 'Dark',
  light: 'Light',
  system: 'System',
}

const paletteLabels: Record<State['palette'], string> = {
  mulberry: 'Mulberry',
  graphite: 'Graphite',
}

const toolbarLabels: Record<State['toolbar'], string> = {
  popup: 'Popup',
  'side-panel': 'Side panel',
}

const inscriptionAddressLabels: Record<State['inscriptionAddresses'], string> = {
  primary: 'Primary address',
  all: 'All addresses',
}

const collectionsLabels = {
  on: 'On',
  off: 'Off',
}

function platformBiometric(): string {
  const agent = typeof navigator === 'undefined' ? '' : navigator.userAgent

  if (/Macintosh|Mac OS X|iPhone|iPad/i.test(agent)) return 'Touch ID'
  if (/Windows/i.test(agent)) return 'Windows Hello'

  return 'Passkey'
}

function choice(action: string, labels: Record<string, string>, chosen: string): string {
  return `
    <div class="popup-track small">
      ${Object.entries(labels)
        .map(
          ([value, label]) =>
            `<button class="popup-seg" ${press(action, value)} aria-pressed="${value === chosen}">${label}</button>`,
        )
        .join('')}
    </div>`
}

export function settings(state: State, wallet: Wallet): string {
  const biometric = platformBiometric()
  const passkeyDetail = /passkey/i.test(biometric)
    ? 'Added Nov 14, 2026'
    : 'Passkey · Added Nov 14, 2026'

  return `
    ${screenHeader('Settings', wallet)}
    <main class="popup-main">
      <div class="popup-group popup-settings">
        <div><span>Appearance</span>${choice('theme', themeLabels, state.theme)}</div>
        <div><span>Palette</span>${choice('palette', paletteLabels, state.palette)}</div>
        <div>
          <span>Auto-lock</span>
          <span class="popup-select">
            <select data-field="autoLock" aria-label="Auto-lock after">
              ${autoLockTimes.map((each) => `<option${each === state.autoLock ? ' selected' : ''}>${each}</option>`).join('')}
            </select>
            <svg class="line" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M3 4.5 6 7.5 9 4.5"/></svg>
          </span>
        </div>
        <div><span>Toolbar opens</span>${choice('toolbar', toolbarLabels, state.toolbar)}</div>
      </div>

      <section class="popup-part">
        <div class="popup-section-head">
          <h2>Unlock methods</h2>
          <button class="popup-button secondary small" type="button" aria-disabled="true">Add passkey</button>
        </div>
        <ul class="popup-group popup-method-list">
          ${
            state.hasPassword
              ? `<li class="popup-method-row split">
                  <button class="popup-method-btn" aria-label="Change password" ${press('sheet', 'unlock-password:0')}>
                    <span>Password</span>
                    <span class="popup-method-action">Change</span>
                  </button>
                  <button class="popup-method-remove" aria-label="Remove password" ${press('sheet', 'remove-password:0')}>Remove</button>
                </li>`
              : `<li>
                  <button class="popup-method-btn" aria-label="Set password" ${press('sheet', 'unlock-password:0')}>
                    <span class="popup-method-copy">
                      <span>Password</span>
                      <small>Not set</small>
                    </span>
                    <span class="popup-method-action">Set${icon('chevronRight', 14)}</span>
                  </button>
                </li>`
          }
          <li class="popup-method-row">
            <span class="popup-method-copy">
              <span>${biometric}</span>
              <small>${passkeyDetail}</small>
            </span>
            ${badge('Active', 'success')}
          </li>
        </ul>
        ${
          !state.hasPassword
            ? `<div class="popup-notice warning">One passkey is your only way in. Add another or set a password so a lost device can't lock you out.</div>`
            : ''
        }
      </section>

      <section class="popup-part">
        <div class="popup-section-head"><h2>Connected sites</h2></div>
        <p class="popup-note">None</p>
      </section>

      <section class="popup-part">
        <div class="popup-section-head"><h2>Portals</h2></div>
        <ul class="popup-group popup-method-list">
          <li class="popup-method-row">
            <span class="popup-method-copy">
              <span class="popup-break">https://portal.saffron.money</span>
              <small>Saffron's portal</small>
            </span>
            ${badge('Default', 'accent')}
          </li>
        </ul>
        <p class="popup-hint">The default portal opens a miniscript wallet that isn't at a portal yet.</p>
      </section>

      <section class="popup-part">
        <div class="popup-section-head"><h2>Servers</h2></div>
        <div class="popup-servers">
          <label class="popup-field"><span>Esplora URL</span><input class="mono" value="https://mempool.ord.net" readonly></label>
          <label class="popup-field"><span>ord URL</span><input class="mono" value="https://node.ord.net" readonly></label>
          <p class="popup-hint">They see every address Saffron looks up.</p>
        </div>
      </section>

      <section class="popup-part">
        <div class="popup-section-head">
          <h2>Chain connection</h2>
          ${badge(state.checkingConnection ? 'Checking' : 'Connected', state.checkingConnection ? '' : 'success')}
        </div>
        <dl class="popup-heights">
          <div class="popup-group"><dt>Esplora</dt><dd>${tip.toLocaleString('en-US')}</dd></div>
          <div class="popup-group"><dt>ord</dt><dd>${tip.toLocaleString('en-US')}</dd></div>
        </dl>
        <div>
          <button class="popup-button secondary small" ${press('checkConnection')}${state.checkingConnection ? ' disabled aria-disabled="true"' : ''}>Check again</button>
        </div>
      </section>

      <section class="popup-part">
        <div class="popup-section-head"><h2>Inscriptions</h2></div>
        <div class="popup-group popup-settings-card">
          <div class="popup-settings-line">
            <span>Show from</span>
            ${choice('inscriptionAddresses', inscriptionAddressLabels, state.inscriptionAddresses)}
          </div>
          <p class="popup-hint">Home lists the inscriptions and coins on a wallet's primary protected address. All addresses lists those on its other protected addresses too.</p>
        </div>
      </section>

      <section class="popup-part">
        <div class="popup-section-head"><h2>Collections</h2></div>
        <div class="popup-group popup-settings-card">
          <div class="popup-settings-line">
            <span>Group inscriptions</span>
            ${choice('collections', collectionsLabels, state.collectionsEnabled ? 'on' : 'off')}
          </div>
          <p class="popup-hint">Saffron groups your inscriptions by collection and estimates their value at floor prices. For that it sends Saffron's collections server the IDs of your inscriptions and of their parents. Off, it sends nothing.</p>
        </div>
      </section>

      <div class="popup-settings-foot">
        <button class="popup-button secondary small" ${press('screen', 'locked')}>Lock now</button>
        <button class="popup-button ghost small danger" ${press('sheet', 'reset:0')}>Reset Saffron</button>
      </div>
    </main>
    ${sheet(state, wallet)}`
}

export function locked(state: State, wallet: Wallet): string {
  return `
    <div class="popup-hero">
      <div class="popup-hero-top">
        <img src="assets/saffron.png" alt="" width="48" height="48">
        <div class="popup-hero-copy">
          <h1>Welcome back</h1>
          <p>Unlock Saffron to see your wallets.</p>
        </div>
      </div>
      <div class="popup-hero-actions">
        ${
          state.hasPassword
            ? `<label class="popup-field">
                <span>Password</span>
                <input type="password" data-field="password" value="${clean(state.passwordDraft)}" autocomplete="off">
              </label>
              <button class="popup-button" ${press('unlockPassword')} data-password-ready${state.passwordDraft ? '' : ' disabled aria-disabled="true"'}>Unlock</button>
              <button class="popup-button secondary" ${press('home')}>Unlock with passkey</button>
              <button class="popup-button ghost small muted-action" ${press('sheet', 'reset:0')}>Forgot your password?</button>`
            : `<button class="popup-button" ${press('home')}>Unlock with passkey</button>
              <button class="popup-button ghost small muted-action" ${press('sheet', 'reset:0')}>Lost your passkey?</button>`
        }
      </div>
    </div>
    ${sheet(state, wallet)}`
}
