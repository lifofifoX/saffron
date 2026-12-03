import { waitsAgain, waitsAgainMessage } from '@saffron/ui'
import type { RecipientCheck, SendPreview, SpendPathSummary } from '../../shared/wallet-types'

export type RecipientNote = { tone: 'danger' | 'warning' | 'info'; text: string }

export function recipientNote(
  check: RecipientCheck,
  kind: SendPreview['kind'],
  path: SpendPathSummary | null,
): RecipientNote {
  if (waitsAgain(check.kind === 'own', path?.older ?? null)) {
    return { tone: 'warning', text: waitsAgainMessage }
  }

  switch (check.kind) {
    case 'lookalike':
      return {
        tone: 'danger',
        text: lookalikeMessage(check.similarLabel, check.similarIsOwn),
      }
    case 'own':
      return ownNote(check.lane, kind)
    case 'contact':
      return contactNote(check.contactName, check.lane, kind)
    case 'sent-before':
      return { tone: 'info', text: "You've sent to this address before." }
    case 'first-time':
      return { tone: 'info', text: "This wallet hasn't sent to this address recently." }
  }
}

export function lookalikeMessage(
  similarLabel: string | null | undefined,
  similarIsOwn: boolean,
): string {
  if (similarLabel) {
    return similarIsOwn
      ? `Looks like ${similarLabel}, one of your wallets, but differs. Compare every character.`
      : `Looks like ${similarLabel} in your address book, but differs. Compare every character.`
  }

  return `Looks like ${similarIsOwn ? 'one of your addresses' : 'an address you sent to'}, but differs. Compare every character.`
}

function ownNote(
  lane: Extract<RecipientCheck, { kind: 'own' }>['lane'],
  kind: SendPreview['kind'],
): RecipientNote {
  if (lane === 'single') return { tone: 'info', text: "This is this wallet's own address." }

  if (lane === 'ordinals') {
    return kind === 'bitcoin'
      ? {
          tone: 'warning',
          text: 'Your protected address, where Saffron never spends bitcoin by default.',
        }
      : { tone: 'info', text: 'This is your own protected address.' }
  }

  return kind === 'inscription'
    ? {
        tone: 'warning',
        text: 'Your payment address. An inscription here can go out with a payment.',
      }
    : { tone: 'info', text: 'This is one of your own payment addresses.' }
}

function contactNote(
  contactName: string,
  lane: Extract<RecipientCheck, { kind: 'contact' }>['lane'],
  kind: SendPreview['kind'],
): RecipientNote {
  if (lane === 'bitcoin' && kind === 'inscription') {
    return {
      tone: 'warning',
      text: `Saved as ${contactName}'s Bitcoin address. An inscription here can go out with a payment.`,
    }
  }

  if (lane === 'ordinals' && kind === 'bitcoin') {
    return {
      tone: 'warning',
      text: `Saved as ${contactName}'s protected address. Bitcoin sent here may stay apart from payments.`,
    }
  }

  const address =
    lane === 'both'
      ? 'Bitcoin and protected address'
      : lane === 'bitcoin'
        ? 'Bitcoin address'
        : 'protected address'
  return { tone: 'info', text: `Saved as ${contactName}'s ${address}.` }
}
