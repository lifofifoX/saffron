import type { CoinSort, CollectionSort } from '../sample/holdings'
import type { CollectionSlug } from '../sample/inscriptions'
import type { Coin, HeldInscription, LaneName, RateId, Wallet, WalletId } from '../sample/wallets'
import { sampleWallets } from '../sample/wallets'

export const screenNames = [
  'home',
  'receive',
  'send',
  'choose-coins',
  'send-inscription',
  'consolidate',
  'bump',
  'review',
  'sent',
  'wallets',
  'details',
  'bitcoin-addresses',
  'protected-addresses',
  'collection',
  'inscription',
  'settings',
  'locked',
] as const

export const tabNames = ['activity', 'coins', 'inscriptions'] as const
export const groupNames = ['payment', 'protected'] as const
export const pickerGroupNames = ['available', 'protected'] as const
export const coinSortNames = ['newest', 'oldest', 'largest', 'smallest'] as const
export const collectionSortNames = ['value', 'name', 'count'] as const
export const sheetKinds = [
  'activity',
  'coin',
  'pick-confirm',
  'details-keys',
  'details-script',
  'details-backup',
  'unlock-password',
  'remove-password',
  'reset',
  'remove-wallet',
] as const
export const themeNames = ['dark', 'light', 'system'] as const
export const paletteNames = ['mulberry', 'graphite'] as const
export const toolbarNames = ['popup', 'side-panel'] as const
export const inscriptionAddressModes = ['primary', 'all'] as const

export type ScreenName = (typeof screenNames)[number]
export type PickerGroup = (typeof pickerGroupNames)[number]
export type SheetKind = (typeof sheetKinds)[number]
export type BumpKind = 'speed-up' | 'cancel' | 'consolidate'

export type Draft = {
  to: string
  amount: string
  max: boolean
  rate: RateId | 'custom'
  custom: string
  editing: boolean // the custom fee rate is being typed
  previousRate: RateId | 'custom'
  previousCustom: string
  picks: string[] | null
  problem: string
}

export type PlanOutput = {
  kind: 'recipient' | 'inscription' | 'change'
  own: boolean
  address: string
  sats: number
}

export type Plan = {
  to: string
  id: string
  amount: number
  rate: number
  fee: number
  change: number
  changeAddress: string
  inputs: number
  chosenCoins: Coin[]
  chosenInscriptions: HeldInscription[]
  gift: HeldInscription | null
  picked: boolean
  pendingInputs: number
  carriedInscriptions: HeldInscription[]
  leaving: number
  bump: {
    kind: BumpKind
    stuckTxid?: string
    stuckFeeRate?: number
    outputs: PlanOutput[]
  } | null
}

export type TrailEntry = {
  screen: ScreenName
  shown: string | null
  collectionSlug: CollectionSlug | null
}

export type State = {
  wallets: Record<WalletId, Wallet>
  walletOrder: WalletId[]
  walletId: WalletId
  screen: ScreenName
  trail: TrailEntry[]
  tab: (typeof tabNames)[number]
  group: (typeof groupNames)[number]
  coinSort: CoinSort
  collectionSort: CollectionSort
  collectionSlug: CollectionSlug | null
  lane: LaneName
  picked: Record<LaneName, number | null> // the address Receive shows, when not the lane's own
  shown: string | null // the inscription ID on screen
  menu: string | null
  sheet: { kind: SheetKind; key: string } | null
  copied: string | null // the Copy that is showing its reply
  draft: Draft
  picker: {
    group: PickerGroup
    sort: CoinSort
    picks: string[] | null
  }
  bump: { kind: 'speed-up' | 'cancel'; txid: string } | null
  plan: Plan | null
  theme: (typeof themeNames)[number]
  palette: (typeof paletteNames)[number]
  autoLock: string
  toolbar: (typeof toolbarNames)[number]
  inscriptionAddresses: (typeof inscriptionAddressModes)[number]
  collectionsEnabled: boolean
  hasPassword: boolean
  passwordDraft: string
  renamingWallet: WalletId | null
  editingCoinLabel: boolean
  checkingConnection: boolean
  sentRecipients: string[]
  made: number // how many sends have been reviewed, so each gets its own transaction
}

export function emptyDraft(to = ''): Draft {
  return {
    to,
    amount: '',
    max: false,
    rate: 'normal',
    custom: '',
    editing: false,
    previousRate: 'normal',
    previousCustom: '',
    picks: null,
    problem: '',
  }
}

export function startingState(walletId: WalletId): State {
  return {
    wallets: sampleWallets(),
    walletOrder: ['savings', 'treasury'],
    walletId,
    screen: 'home',
    trail: [],
    tab: 'activity',
    group: 'payment',
    coinSort: 'newest',
    collectionSort: 'value',
    collectionSlug: null,
    lane: 'bitcoin',
    picked: { bitcoin: null, protected: null },
    shown: null,
    menu: null,
    sheet: null,
    copied: null,
    draft: emptyDraft(),
    picker: { group: 'available', sort: 'largest', picks: null },
    bump: null,
    plan: null,
    theme: 'dark',
    palette: 'graphite',
    autoLock: '15 min',
    toolbar: 'popup',
    inscriptionAddresses: 'primary',
    collectionsEnabled: true,
    hasPassword: false,
    passwordDraft: '',
    renamingWallet: null,
    editingCoinLabel: false,
    checkingConnection: false,
    sentRecipients: [],
    made: 0,
  }
}

export function walletOf(state: State): Wallet {
  return state.wallets[state.walletId]
}

export function shownInscription(state: State): HeldInscription {
  const found =
    state.shown === null
      ? undefined
      : walletOf(state).inscriptions.find((item) => item.id === state.shown)

  if (!found) throw new Error('No inscription is on screen')

  return found
}
