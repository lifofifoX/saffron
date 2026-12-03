import {
  canTrustPortal,
  defaultPortalOf,
  isOwnPortal,
  portalsOf,
  samePortal,
} from '../../config/portal'
import { changeSettings, loadSettings } from './settings'

// Saffron's own portal, then those the user trusted by signing in there. Only these may call the
// portal's methods and have Saffron keep an invite link. An invite link the user pastes opens at
// any portal the build may trust, which gives that portal nothing until they sign in there.
export async function trustedPortals(): Promise<string[]> {
  return portalsOf((await loadSettings()).trustedPortals)
}

export async function isTrustedPortal(origin: string): Promise<boolean> {
  return (await trustedPortals()).some((portal) => samePortal(portal, origin))
}

export async function trustPortal(origin: string): Promise<void> {
  if (!canTrustPortal(origin)) throw new Error(`Saffron can't use ${origin} as a portal`)

  await changeSettings((settings) =>
    portalsOf(settings.trustedPortals).some((portal) => samePortal(portal, origin))
      ? settings
      : { ...settings, trustedPortals: [...settings.trustedPortals, origin] },
  )
}

export async function forgetPortal(origin: string): Promise<void> {
  if (isOwnPortal(origin)) throw new Error("Saffron's own portal stays")

  await changeSettings((settings) => ({
    ...settings,
    trustedPortals: settings.trustedPortals.filter((portal) => portal !== origin),
    defaultPortal: settings.defaultPortal === origin ? null : settings.defaultPortal,
  }))
}

// The portal that opens a wallet that isn't at a portal yet.
export async function defaultPortal(): Promise<string> {
  return defaultPortalOf((await loadSettings()).defaultPortal)
}

export async function setDefaultPortal(origin: string): Promise<void> {
  if (!(await isTrustedPortal(origin))) throw new Error(`${origin} isn't a portal Saffron trusts`)

  await changeSettings((settings) => ({
    ...settings,
    defaultPortal: isOwnPortal(origin) ? null : origin,
  }))
}
