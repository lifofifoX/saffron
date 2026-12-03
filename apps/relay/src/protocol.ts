// The relay stores and forwards sealed bodies. Only members, who hold the wallet's secret, can read them.
// Joining takes a session of a signed-in account, and the relay names who posted each body.

import { hmac } from '@noble/hashes/hmac.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { isCount, parseAccountId } from '@saffron/core'
import { base64urlnopad } from '@scure/base'

export const maximumBodyLength = 262_144
export const maximumClientMessageLength = maximumBodyLength + 1024
export const maximumEventsLength = 8_388_608
// What a shorter body counts as towards a wallet's events, so their cap also bounds how many a
// wallet keeps and a join replays: 32,768.
export const minimumCountedLength = 256
export const maximumListLength = 524_288 // a sealed wallet list, base64url: 50 wallets of 20 keys fit
// Two strings of at most maximumPortalTextLength characters in JSON.
export const maximumSignInRequestBytes = 16_384
export const maximumWalletListRequestBytes = maximumListLength + 1024

// Members can wait a long time for cosigners, so the portal pings an open connection. The relay
// answers on its own, without waking the wallet's object.
export const keepAlive = {
  request: 'ping',
  response: 'pong',
  intervalMilliseconds: 30_000,
} as const

// Each is base64url without padding.
export const walletIdBytes = 16
export const tokenBytes = 32
export const sessionBytes = 32
export const authorBytes = 16
export const authorSecretBytes = 32 // each wallet's, which only the relay holds

export const sessionSeconds = 30 * 24 * 60 * 60

export const signInAgainMessage = 'Your sign-in ended. Sign in again.'
export const requestTooLargeMessage = 'That request is too large.'
export const unreadableSignInMessage = "The portal couldn't read this sign-in. Sign in again."
export const usedSignInMessage = 'This sign-in was used already. Sign in again.'
export const wrongSignatureMessage = "This signature isn't the account's."

const walletIdPattern = base64urlPattern(walletIdBytes)
const tokenPattern = base64urlPattern(tokenBytes)
const sessionPattern = base64urlPattern(sessionBytes)
const authorPattern = base64urlPattern(authorBytes)
const bodyPattern = /^[A-Za-z0-9_-]+$/

export type ClientMessage =
  | { type: 'join'; token: string; after: number; account: string; session: string }
  | { type: 'post'; body: string }

export type ServerMessage =
  | { type: 'message'; sequence: number; author: string; body: string }
  | { type: 'ready'; author: string } // the joined account's own author in the wallet
  | { type: 'error'; message: string }

// The account HTTP API, under /accounts/<account ID>/.
export type AccountRoute = { accountId: string; part: 'sessions' | 'wallets' }
export type SignInAnswer = { session: string; expiresAt: number }
export type WalletList = { version: number; body: string | null } // 0 and null before any write
export type WalletListWrite = { version: number; body: string } // the version it replaces
// A list written since the writer read it comes back, for the change to go on top of.
export type ListWriteAnswer = { ok: true; version: number } | { ok: false; current: WalletList }
export type AccountError = { error: string }

export function eventsPath(walletId: string): string {
  return `/events/${walletId}`
}

// The WebSocket for a wallet's events at the relay's origin.
export function eventsUrl(relayOrigin: string, walletId: string): URL {
  const url = new URL(eventsPath(walletId), relayOrigin)

  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'

  return url
}

export function walletIdOfPath(path: string): string | null {
  const walletId = path.startsWith('/events/') ? path.slice('/events/'.length) : ''

  return isWalletId(walletId) ? walletId : null
}

export function isWalletId(value: string): boolean {
  return walletIdPattern.test(value)
}

export function accountPath(accountId: string, part: AccountRoute['part']): string {
  return `/accounts/${accountId}/${part}`
}

export function accountRouteOf(path: string): AccountRoute | null {
  const [empty, accounts, accountId = '', part, ...rest] = path.split('/')

  if (empty !== '' || accounts !== 'accounts' || rest.length > 0) return null
  if (part !== 'sessions' && part !== 'wallets') return null

  return parseAccountId(accountId) ? { accountId, part } : null
}

// What members see of who posted: the same for an account throughout a wallet, and unlinkable
// across wallets, so cosigners never learn each other's address or Saffron key. It is keyed with
// the wallet's secret, which only the relay holds, so no member can test a guessed account, such
// as an address that paid the wallet, against an author.
export function walletAuthor(secret: Uint8Array, accountId: string): string {
  const digest = hmac(sha256, secret, new TextEncoder().encode(accountId))

  return base64urlnopad.encode(digest.slice(0, authorBytes))
}

export function isSession(value: unknown): value is string {
  return typeof value === 'string' && sessionPattern.test(value)
}

export function parseClientMessage(text: string): ClientMessage | null {
  if (text.length > maximumClientMessageLength) return null

  const message = parseObject(text)

  if (
    message?.type === 'join' &&
    isToken(message.token) &&
    isCount(message.after) &&
    typeof message.account === 'string' &&
    parseAccountId(message.account) !== null &&
    isSession(message.session)
  ) {
    return {
      type: 'join',
      token: message.token,
      after: message.after,
      account: message.account,
      session: message.session,
    }
  }

  if (message?.type === 'post' && isBody(message.body)) return { type: 'post', body: message.body }

  return null
}

export function parseServerMessage(text: string): ServerMessage | null {
  const message = parseObject(text)

  if (
    message?.type === 'message' &&
    isCount(message.sequence) &&
    isAuthor(message.author) &&
    isBody(message.body)
  ) {
    return {
      type: 'message',
      sequence: message.sequence,
      author: message.author,
      body: message.body,
    }
  }

  if (message?.type === 'ready' && isAuthor(message.author)) {
    return { type: 'ready', author: message.author }
  }

  if (message?.type === 'error' && typeof message.message === 'string') {
    return { type: 'error', message: message.message }
  }

  return null
}

export function parseSignInAnswer(text: string): SignInAnswer | null {
  const { session, expiresAt } = parseObject(text) ?? {}

  return isSession(session) && isCount(expiresAt) ? { session, expiresAt } : null
}

export function parseWalletList(text: string): WalletList | null {
  const { version, body } = parseObject(text) ?? {}

  if (!isCount(version)) return null
  if (body === null) return version === 0 ? { version, body } : null

  return isListBody(body) ? { version, body } : null
}

export function parseWalletListWrite(text: string): WalletListWrite | null {
  const { version, body } = parseObject(text) ?? {}

  return isCount(version) && isListBody(body) ? { version, body } : null
}

// A write's answer: the version it made.
export function parseListVersion(text: string): number | null {
  const { version } = parseObject(text) ?? {}

  return isCount(version) ? version : null
}

function isListBody(value: unknown): value is string {
  return typeof value === 'string' && value.length <= maximumListLength && bodyPattern.test(value)
}

export function parseObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text)

    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function isToken(value: unknown): value is string {
  return typeof value === 'string' && tokenPattern.test(value)
}

function isAuthor(value: unknown): value is string {
  return typeof value === 'string' && authorPattern.test(value)
}

function isBody(value: unknown): value is string {
  return typeof value === 'string' && value.length <= maximumBodyLength && bodyPattern.test(value)
}

function base64urlPattern(bytes: number): RegExp {
  return new RegExp(`^[A-Za-z0-9_-]{${Math.ceil((bytes * 4) / 3)}}$`)
}
