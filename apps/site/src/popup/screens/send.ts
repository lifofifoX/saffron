import { clean, count, formatFeeRate, formatSats } from '../../format'
import { icon } from '../../icons'
import { picture } from '../../sample/inscriptions'
import { rates, type Wallet } from '../../sample/wallets'
import { currentPicks } from '../plan'
import { type State, shownInscription } from '../state'
import { menu } from './menu'
import { press, screenHeader } from './parts'

function recipient(state: State): string {
  return `
    <label class="popup-field">
      <span>Recipient address</span>
      <input class="mono" data-field="to" value="${clean(state.draft.to)}" placeholder="Enter a bitcoin address" autocomplete="off" spellcheck="false">
    </label>`
}

function feePicker(state: State, cosigned = false): string {
  const { rate, custom, editing } = state.draft
  const segment = (id: string, name: string, under: string) =>
    `<button class="popup-seg tall" ${press('rate', id)} aria-pressed="${!editing && id === rate}"><span>${name}</span><small>${under}</small></button>`

  return `
    <fieldset class="popup-fees">
      <legend>Network fee</legend>
      <div class="popup-track">
        ${rates.map(({ id, name, perByte }) => segment(id, name, `${perByte} sat/vB`)).join('')}
        ${
          editing
            ? `<label class="popup-seg tall editing"><input data-field="custom" value="${clean(custom)}" inputmode="decimal" aria-label="Custom fee rate in sat/vB" autocomplete="off"><small>sat/vB</small></label>`
            : segment('custom', 'Custom', custom ? `${clean(custom)} sat/vB` : icon('pencil', 12))
        }
      </div>
      ${
        cosigned
          ? `<p class="popup-hint popup-rates-note">These rates are Saffron's estimates. The portal works out the rate for the speed you choose.</p>`
          : ''
      }
    </fieldset>`
}

function spendPathPicker(wallet: Wallet): string {
  const path = wallet.miniscript?.spendPaths[0]

  if (!path) return ''

  return `
    <fieldset class="popup-fees">
      <legend>Spend with</legend>
      <div class="popup-track popup-path-track">
        <button type="button" class="popup-path-choice" aria-pressed="true">
          <span class="popup-path-signers">${path.cosigned.signers}</span>
          <span class="popup-path-meta">${path.cosigned.cosigners}</span>
          <span class="popup-path-meta">${path.cosigned.wait}</span>
          <span class="popup-path-tag">Portal</span>
        </button>
      </div>
    </fieldset>`
}

function problem(state: State): string {
  return state.draft.problem
    ? `<div class="popup-notice danger" role="alert">${state.draft.problem}</div>`
    : ''
}

export function send(state: State, wallet: Wallet): string {
  const { amount, max, rate, editing } = state.draft
  const cosigned = wallet.miniscript !== null
  const customForPortal = cosigned && (rate === 'custom' || editing)
  const picks = currentPicks(wallet, state.draft.picks)

  return `
    ${screenHeader('Send bitcoin', wallet, { walletBar: 'full' })}
    <main class="popup-main">
      ${recipient(state)}
      <div class="popup-group popup-send-amount">
        <div class="popup-field large">
          <span>Amount (BTC)</span>
          <span class="popup-field-row">
            <input data-field="amount" value="${clean(amount)}" placeholder="${max ? 'Maximum' : '0.00'}" inputmode="decimal" aria-label="Amount (BTC)" autocomplete="off">
            <button class="popup-max" ${press('max')} aria-pressed="${max}">${max ? icon('check', 14) : ''}Max</button>
          </span>
          <small data-note></small>
        </div>
      </div>
      ${cosigned ? spendPathPicker(wallet) : ''}
      ${feePicker(state, cosigned)}
      ${customForPortal ? '<div class="popup-notice">The portal takes Slow, Normal or Fast. Choose one of them to continue.</div>' : ''}
      ${
        !cosigned
          ? `<button class="popup-group popup-picker-link" ${press('openPicker')}>
              <span>Coins</span>
              <span class="popup-picker-summary">${picks ? `${count(picks.length, 'coin')} selected` : 'Automatic'}</span>
              ${icon('chevronRight', 14)}
            </button>`
          : ''
      }
    </main>
    <footer class="popup-foot">
      ${problem(state)}
      ${
        cosigned
          ? `<p class="popup-hint">Cosigners will sign this proposal in the portal at ${wallet.miniscript?.portalHost}. The portal gets this payment and which of the wallet's coins are locked in Saffron.</p>
             <button class="popup-button" ${press('jumpPortal')} data-ready>Continue in portal</button>`
          : `<button class="popup-button" ${press('review')} data-ready>Review</button>`
      }
    </footer>
    ${menu(state, wallet)}`
}

export function sendInscription(state: State, wallet: Wallet): string {
  const each = shownInscription(state)

  return `
    ${screenHeader('Send inscription', wallet, { walletBar: 'full' })}
    <main class="popup-main">
      <div class="popup-group popup-gift">
        ${picture(each)}
        <div><p>#${each.number}</p><small>${formatSats(each.sats)}</small></div>
      </div>
      ${recipient(state)}
      ${feePicker(state)}
    </main>
    <footer class="popup-foot">
      ${problem(state)}
      <button class="popup-button" ${press('review')} data-ready>Review</button>
    </footer>
    ${menu(state, wallet)}`
}

export function consolidate(state: State, wallet: Wallet): string {
  return `
    ${screenHeader('Combine coins', wallet, { walletBar: 'full' })}
    <main class="popup-main">
      <p class="popup-note">Combines every plain coin Send can spend into one, so later sends spend fewer coins. Coins with inscriptions, pending ones, and coins Saffron or you protect stay as they are.</p>
      ${feePicker(state)}
    </main>
    <footer class="popup-foot">
      ${problem(state)}
      <button class="popup-button" ${press('review')} data-ready>Review</button>
    </footer>
    ${menu(state, wallet)}`
}

export function bump(state: State, wallet: Wallet): string {
  const target = state.bump
  const entry = wallet.activity.find((item) => item.id === target?.txid)
  const isCancel = target?.kind === 'cancel'
  const title = isCancel ? 'Cancel send' : 'Speed up'
  const description = isCancel
    ? 'Sends its coins back to this wallet at a higher fee, in place of the waiting send. Coins that may carry inscriptions, and coins you locked, return whole to your protected address. A block may still take the send first.'
    : 'Sends the same transaction again at a higher fee, in place of the waiting one. Its change pays the extra, and plain bitcoin when change runs short.'

  return `
    ${screenHeader(title, wallet, { walletBar: 'full' })}
    <main class="popup-main">
      <p class="popup-note">${description}</p>
      ${entry?.bump ? `<p class="popup-stuck-rate">Now it pays ${formatFeeRate(entry.bump.feeRate)}.</p>` : ''}
      ${feePicker(state)}
    </main>
    <footer class="popup-foot">
      ${problem(state)}
      <button class="popup-button" ${press('review')} data-ready>Review</button>
    </footer>
    ${menu(state, wallet)}`
}
