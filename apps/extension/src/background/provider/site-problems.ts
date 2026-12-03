import {
  AssetAtRiskError,
  type AssetRisk,
  assetRiskMessage,
  InsufficientFundsError,
} from '@saffron/core'
import { providerErrorCodes } from '@saffron/provider'
import { LockedError } from '../services/session'
import { isChainFailure } from '../services/site-sync'
import { broadcastUnknownOf, RequestProblem } from './approvals'
import { lockedError } from './connections'

// A request Saffron won't carry out shows its reason alone, and the site hears it with its own
// code: an inscription at risk, too little to spend, a read the server didn't finish, a broadcast
// that may have gone out, a lock meanwhile, or anything else in what the site sent. A failed read's
// reason stays in the window: the site hears the code with Saffron's own words (heardFailure).
export function siteProblemOf(error: unknown): unknown {
  const broadcastUnknown = broadcastUnknownOf(error)

  if (broadcastUnknown) return new RequestProblem(broadcastUnknown.message, broadcastUnknown.code)
  if (error instanceof AssetAtRiskError) {
    return new RequestProblem(riskMessage(error.risks), providerErrorCodes.assetAtRisk)
  }
  if (error instanceof InsufficientFundsError) {
    return new RequestProblem(error.message, providerErrorCodes.insufficientFunds)
  }
  if (isChainFailure(error)) {
    return new RequestProblem(error.message, providerErrorCodes.indexerUnavailable)
  }
  if (error instanceof LockedError) {
    const locked = lockedError()

    return new RequestProblem(locked.message, locked.code)
  }
  if (error instanceof Error) return new RequestProblem(error.message)

  return error
}

function riskMessage(risks: readonly AssetRisk[]): string {
  return risks.map((risk) => `${assetRiskMessage(risk)}.`).join(' ')
}
