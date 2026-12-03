import { present } from '../../checks'
import {
  clean,
  formatBitcoin,
  formatFeeRate,
  formatSats,
  grouped,
  inscriptionNoun,
} from '../../format'
import { icon } from '../../icons'
import type { Wallet } from '../../sample/wallets'
import { recipientNoteFor } from '../plan'
import type { Plan, State } from '../state'
import { amountDisplay, explorerLink, press, screenHeader } from './parts'

const bumpTitles = {
  'speed-up': 'Speed up',
  cancel: 'Cancel send',
  consolidate: 'Combine coins',
} as const

function sentTitleOf(plan: Plan): string {
  if (plan.bump?.kind === 'speed-up') return 'Send sped up'
  if (plan.bump?.kind === 'cancel') return 'Cancellation sent'
  if (plan.bump?.kind === 'consolidate') return 'Coins combined'

  return plan.gift ? 'Inscription sent' : 'Bitcoin sent'
}

function outputLabel(output: NonNullable<Plan['bump']>['outputs'][number]): string {
  if (output.own) {
    return output.kind === 'inscription' ? 'Inscription to your address' : 'To your address'
  }

  if (output.kind === 'inscription') return 'Inscription to'
  if (output.kind === 'change') return 'Change'

  return 'Pays'
}

function bumpSummary(plan: Plan): string {
  const bump = present(plan.bump, 'bump')
  const description =
    bump.kind === 'consolidate'
      ? `Combines ${plan.inputs.toLocaleString('en-US')} coins into one.`
      : `Replaces the send paying ${formatFeeRate(bump.stuckFeeRate ?? 0)} with one paying ${formatFeeRate(plan.rate)}.`

  return `
    <section class="popup-stack">
      <span class="popup-bump-kicker">${bumpTitles[bump.kind]}</span>
      <p class="popup-bump-desc">${description}</p>
      <ul class="popup-group popup-outputs" aria-label="Outputs">
        ${bump.outputs
          .map(
            (output) => `
              <li>
                <span>${outputLabel(output)}: ${formatBitcoin(output.sats)} BTC</span>
                <p class="popup-address">${grouped(clean(output.address))}</p>
              </li>`,
          )
          .join('')}
      </ul>
    </section>`
}

export function review(state: State, wallet: Wallet): string {
  const plan = present(state.plan, 'plan')
  const {
    to,
    amount,
    fee,
    rate,
    change,
    inputs,
    gift,
    picked,
    pendingInputs,
    carriedInscriptions,
  } = plan
  const cancels = plan.bump?.kind === 'cancel'
  const sendsGift = gift !== null && !cancels
  const note = plan.bump ? null : recipientNoteFor(state, wallet, plan)

  return `
    ${screenHeader('Review', wallet, { walletBar: 'minimal' })}
    <main class="popup-main popup-review-main">
      ${
        plan.bump
          ? bumpSummary(plan)
          : `<section class="popup-stack">
              <div class="popup-group popup-sending">
                <span>${sendsGift ? 'Sending an inscription with' : 'Sending'}</span>
                ${amountDisplay(amount)}
              </div>
              <div class="popup-to"><span>To</span><p class="popup-address">${grouped(clean(to))}</p></div>
              ${note ? `<div class="popup-notice ${note.tone === 'warning' ? 'warning' : ''}">${note.text}</div>` : ''}
            </section>`
      }
      ${sendsGift ? `<div class="popup-notice"><span>Moves to the recipient:</span><b>Inscription #${gift.number}</b></div>` : ''}
      ${
        !sendsGift && !cancels && carriedInscriptions.length > 0
          ? `<div class="popup-notice warning">This send spends ${picked ? 'coins you picked' : 'a coin'} carrying ${carriedInscriptions.map((item) => `#${item.number}`).join(', ')}. ${carriedInscriptions.length > 1 ? 'They' : 'It'} may end up with the recipient.</div>`
          : ''
      }
      ${
        pendingInputs > 0
          ? `<div class="popup-notice warning">This send spends ${pendingInputs === 1 ? 'a pending coin' : `${pendingInputs} pending coins`}. Inscriptions on ${pendingInputs === 1 ? 'it' : 'them'}, if any, may go to the recipient or to the fee.</div>`
          : ''
      }
      ${
        cancels && carriedInscriptions.length > 0
          ? `<div class="popup-notice">Returns a coin carrying ${carriedInscriptions.length} ${inscriptionNoun(carriedInscriptions.length)} whole to your protected address.</div>`
          : ''
      }
      <dl class="popup-group popup-rows">
        <div><dt>Network fee</dt><dd>${formatSats(fee)}<small>${formatFeeRate(rate)}</small></dd></div>
        ${sendsGift ? `<div><dt>Postage (goes to recipient)</dt><dd>${formatBitcoin(amount)} BTC</dd></div>` : ''}
        <div><dt>Inputs</dt><dd>${inputs}${picked ? ', picked by you' : ''}</dd></div>
        ${change && !plan.bump ? `<div><dt>Change</dt><dd>${formatBitcoin(change)} BTC</dd></div>` : ''}
        <div><dt>${sendsGift || plan.bump ? 'Total leaving wallet' : 'Total'}</dt><dd><strong>${formatBitcoin(plan.leaving)} BTC</strong></dd></div>
      </dl>
    </main>
    <footer class="popup-foot">
      <div class="popup-pair">
        <button class="popup-button secondary" ${press('back')}>${cancels ? 'Back' : 'Cancel'}</button>
        <button class="popup-button" ${press('confirm')}>Confirm and send</button>
      </div>
    </footer>`
}

export function sent(state: State, wallet: Wallet): string {
  const plan = present(state.plan, 'plan')
  const copied = state.copied === 'sent'

  return `
    ${screenHeader(sentTitleOf(plan), wallet, { walletBar: 'minimal', back: false })}
    <main class="popup-main">
      <div class="popup-done">
        <span>${icon('check', 20)}</span>
        <p>The transaction is in the mempool and will confirm in the next blocks.</p>
      </div>
      <div class="popup-receipt">
        <span>Transaction ID</span>
        <p class="popup-group popup-address">${grouped(plan.id)}</p>
        <div>
          <button class="popup-button secondary small ${copied ? 'replied' : ''}" ${press('reply', 'sent')}>${copied ? `<span class="popup-tick-draw">${icon('check', 14)}</span>Copied` : 'Copy transaction ID'}</button>
          ${explorerLink('mempool.space')}
        </div>
      </div>
    </main>
    <footer class="popup-foot">
      <button class="popup-button" ${press('home')}>Done</button>
    </footer>`
}
