import {
  accountId,
  addressAccount,
  createStandardAccount,
  mnemonicToSeed,
  networks,
  paymentAddress,
} from '@saffron/core'
import { base64urlnopad } from '@scure/base'
import type { PortalSession } from '../src/account/session'

const seed = await mnemonicToSeed(`${'zoo '.repeat(11)}wrong`, '')
const { address } = paymentAddress(createStandardAccount(seed, networks.regtest), 'receive', 0)

export const saffronSession: PortalSession = {
  account: `saffron-${'ab'.repeat(32)}`,
  session: 'S'.repeat(43),
  expiresAt: Date.now() + 86_400_000,
  listKey: base64urlnopad.encode(new Uint8Array(32).fill(7)),
  fingerprint: '73c5da0a',
}

export const ledgerSession: PortalSession = {
  account: accountId(addressAccount(address)),
  session: 'L'.repeat(43),
  expiresAt: Date.now() + 86_400_000,
  listKey: null,
  fingerprint: '73c5da0a',
}

export const addressSession: PortalSession = {
  account: accountId(addressAccount(address)),
  session: 'T'.repeat(43),
  expiresAt: Date.now() + 86_400_000,
  listKey: null,
  fingerprint: null,
}
