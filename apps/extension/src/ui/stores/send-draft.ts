import { signal } from '@preact/signals'
import type { FeeOptions } from '@saffron/chain'
import type { CoinPicks } from '../../shared/wallet-types'
import type { Screen } from './navigation'

type PresetSpeed = Exclude<keyof FeeOptions, 'estimated'>

export type FeeChoice = { speed: PresetSpeed | 'custom'; customRate: string }

export const defaultFeeChoice: FeeChoice = { speed: 'normal', customRate: '' }

// What a Send form holds, kept while the popup closes and opens again. Never a secret: a hash
// lock's secrets stay in their fields only.
export type SendDraft = {
  recipient: string
  amount: string
  sendMax: boolean
  fee: FeeChoice
  pathIndex: number | null
  coins: CoinPicks | null // null lets coin selection choose
  coinPicker?: { picks: CoinPicks | null } | null // edits on Choose coins, until applied or discarded
}

export const emptySendDraft: SendDraft = {
  recipient: '',
  amount: '',
  sendMax: false,
  fee: defaultFeeChoice,
  pathIndex: null,
  coins: null,
}

// By the screen each one belongs to, so an inscription keeps its own.
export const sendDrafts = signal<Record<string, SendDraft>>({})

export const bitcoinDraftKey = 'send'

export function inscriptionDraftKey(inscriptionId: string): string {
  return `send-inscription:${inscriptionId}`
}

function draftKey(screen: Screen): string | null {
  if (screen.name === 'send') return bitcoinDraftKey
  if (screen.name === 'send-inscription') return inscriptionDraftKey(screen.inscriptionId)

  return null
}

export function updateDraft(key: string, change: Partial<SendDraft>, start = emptySendDraft): void {
  const current = sendDrafts.value[key]
  // A sync can report the same spend path while the user is confirming a portal handoff.
  if (
    current &&
    Object.entries(change).every(([field, value]) => current[field as keyof SendDraft] === value)
  )
    return

  sendDrafts.value = {
    ...sendDrafts.value,
    [key]: { ...(current ?? start), ...change },
  }
}

// A draft lasts as long as its screen is on the stack.
export function draftsFor(stack: readonly Screen[]): Record<string, SendDraft> {
  const keys = new Set(stack.map(draftKey))

  return Object.fromEntries(Object.entries(sendDrafts.value).filter(([key]) => keys.has(key)))
}

export function clearSendDrafts(): void {
  sendDrafts.value = {}
}
