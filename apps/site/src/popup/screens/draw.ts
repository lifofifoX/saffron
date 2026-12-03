import type { Wallet } from '../../sample/wallets'
import { type ScreenName, type State, walletOf } from '../state'
import { bitcoinAddresses, protectedAddressList } from './addresses'
import { chooseCoins } from './coin-picker'
import { collection } from './collection'
import { details } from './details'
import { home } from './home'
import { inscription } from './inscription'
import { receive } from './receive'
import { review, sent } from './review'
import { bump, consolidate, send, sendInscription } from './send'
import { locked, settings } from './settings'
import { wallets } from './wallets'

const screens: Record<ScreenName, (state: State, wallet: Wallet) => string> = {
  home,
  receive,
  send,
  'choose-coins': chooseCoins,
  'send-inscription': sendInscription,
  consolidate,
  bump,
  review,
  sent,
  wallets,
  details,
  'bitcoin-addresses': bitcoinAddresses,
  'protected-addresses': protectedAddressList,
  collection,
  inscription,
  settings,
  locked,
}

// Each screen of the popup as HTML, drawn from its state as the extension draws it.
export function draw(state: State): string {
  return screens[state.screen](state, walletOf(state))
}
