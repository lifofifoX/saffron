import { isReleaseBuild } from '@saffron/chain'
import { isProviderOrigin } from './provider'

// The hosted portal (`deploy:saffron` in apps/relay), which a release build opens.
export const hostedPortalUrl = 'https://portal.saffron.money'

// The local portal (`pnpm --filter @saffron/portal dev`), which every other build opens: the dev
// server's and the tests'.
export const localPortalUrl = 'http://127.0.0.1:5174'

// Vite serves the local portal at either loopback name.
const localPortalOrigins = [localPortalUrl, 'http://localhost:5174']

const maximumInviteLinkLength = 2048

// Saffron's own portal, which it always trusts: the hosted one alone in a release build.
export function ownPortalUrl(): string {
  return isReleaseBuild(import.meta.env.MODE) ? hostedPortalUrl : localPortalUrl
}

// Saffron's own portal first, then those the user trusted, as Settings keeps them.
export function portalsOf(trustedPortals: readonly string[]): string[] {
  return [ownPortalUrl(), ...trustedPortals]
}

// Settings keep no default until the user picks another portal than Saffron's own.
export function defaultPortalOf(defaultPortal: string | null): string {
  return defaultPortal ?? ownPortalUrl()
}

export function isOwnPortal(origin: string): boolean {
  if (isReleaseBuild(import.meta.env.MODE)) return origin === hostedPortalUrl

  return localPortalOrigins.includes(origin)
}

// Saffron's own portal is one portal at either name it has.
export function samePortal(origin: string, other: string): boolean {
  return origin === other || (isOwnPortal(origin) && isOwnPortal(other))
}

// A site the user may trust as a portal by signing in there: any https site, and in a development
// build a local one too, such as a portal of one's own run locally.
export function canTrustPortal(origin: string): boolean {
  if (isOwnPortal(origin)) return true
  if (!URL.canParse(origin)) return false

  const url = new URL(origin)

  if (url.origin !== origin || !isProviderOrigin(url)) return false

  return url.protocol === 'https:' || !isReleaseBuild(import.meta.env.MODE)
}

// A wallet's invite link at a portal, with the wallet's secret after the #. Stored links are read
// by this rule too (parseWalletState), so one it stops taking is dropped from its wallet.
export function isInviteLink(link: string): boolean {
  if (link.length > maximumInviteLinkLength || !URL.canParse(link)) return false

  const url = new URL(link)

  return (
    ['https:', 'http:'].includes(url.protocol) && canTrustPortal(url.origin) && url.hash.length > 1
  )
}

export function portalOf(link: string): string {
  return new URL(link).origin
}
