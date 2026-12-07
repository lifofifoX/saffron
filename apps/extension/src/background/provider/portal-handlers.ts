import { maximumPortalTextLength, networks, parseSignInText, signInProblem } from '@saffron/core'
import { maximumWalletIdLength, type PortalRequests } from '@saffron/provider'
import type { WalletNetwork } from '../../shared/wallet-types'
import { newHandoff } from '../services/portal-handoffs'
import {
  type ProvableKey,
  provableKey,
  proveKey,
  signInToPortal,
  walletForPortal,
} from '../services/portal-signing'
import { trustPortal } from '../services/trusted-portals'
import { requestApproval } from './approvals'
import {
  requestedNetwork,
  requirePortalCandidate,
  requireTrustedPortal,
  statementOf,
} from './portal-params'
import { proofView, setUpView, signInView } from './portal-views'
import { invalidParams, optionsOf, type ProviderHandler } from './provider-params'

// The portal's own methods. Each is checked against the portal's origin before a window opens:
// signing in trusts a portal, and the rest answer only a trusted one.
export const portalHandlers: Record<keyof PortalRequests, ProviderHandler> = {
  signInToPortal: async (origin, params, requesterGone) => {
    requirePortalCandidate(origin)

    const text = signInTextOf(origin, params)

    return requestApproval(
      {
        origin,
        reasonsFor: 'trusted portals',
        viewKind: 'portal-sign-in',
        view: () => signInView(origin),
        // The window may stay open past the sign-in's window, so it is checked again.
        perform: async ({ walletId }) => {
          signInTextOf(origin, params)

          // Trusted only once the sign-in is made: one that fails leaves no portal behind.
          const signedIn = await signInToPortal(walletId, origin, text)

          await trustPortal(origin)

          return signedIn
        },
      },
      requesterGone,
    )
  },
  proveMiniscriptKey: async (origin, params, requesterGone) => {
    await requireTrustedPortal(origin)

    const network = requestedNetwork(params)
    const key = keyOf(params, network)
    const { statement, slot } = statementOf(origin, params)

    return requestApproval(
      {
        origin,
        reasonsFor: 'trusted portals',
        viewKind: 'miniscript-proof',
        view: () => proofView(origin, network, key, slot, statement),
        // The portal may have been removed while the window was open.
        perform: async ({ walletId }) => {
          await requireTrustedPortal(origin)

          return { signature: await proveKey(walletId, key, networks[network], statement) }
        },
      },
      requesterGone,
    )
  },
  setUpMiniscriptWallet: async (origin, params, requesterGone) => {
    await requireTrustedPortal(origin)

    const walletId = walletIdOf(params)

    return requestApproval(
      {
        origin,
        reasonsFor: 'trusted portals',
        viewKind: 'portal-set-up',
        view: () => setUpView(origin, walletId),
        perform: async () => {
          await requireTrustedPortal(origin)
          await walletForPortal(walletId, origin)

          return { handoff: await newHandoff(walletId, origin) }
        },
      },
      requesterGone,
    )
  },
}

function signInTextOf(origin: string, params: unknown): string {
  const { challenge } = optionsOf(params)
  const parsed =
    typeof challenge === 'string' && challenge.length <= maximumPortalTextLength
      ? parseSignInText(challenge)
      : null

  if (!parsed) throw invalidParams("challenge must be the portal's sign-in text")

  const problem = signInProblem(parsed, origin, Date.now())

  if (problem) throw invalidParams(problem)

  return challenge as string
}

function walletIdOf(params: unknown): string {
  const { walletId } = optionsOf(params)

  if (typeof walletId !== 'string' || walletId.length > maximumWalletIdLength) {
    throw invalidParams('walletId must be one of the wallets Saffron named at sign-in')
  }

  return walletId
}

function keyOf(params: unknown, network: WalletNetwork): ProvableKey {
  const { key } = optionsOf(params)
  const provable = typeof key === 'string' ? provableKey(key, networks[network]) : null

  if (!provable) {
    throw invalidParams(
      `key must be a key Saffron shares, [fingerprint/87'/${networks[network].coinType}'/n']xpub`,
    )
  }

  return provable
}
