import type { BuildNetwork } from './default-endpoints'
import type { EsploraBlock } from './esplora'
import { ChainError } from './http'

// The median time past of the last 11 blocks normally sits about an hour behind the clock. With
// blocks found as a Poisson process, a healthy tip sits more than 4 hours behind for about a minute
// and a half a year at the usual 10-minute average, and far longer while blocks run slow; more than
// 6 hours is negligible even at a 12-minute average. A stall shorter than that can't be told from
// slow blocks. Regtest mines on demand, so its tip can be days old.
const maximumTipAgeSeconds = 6 * 3_600

// The server answered, with a tip too old to count confirmations and timelocks against.
export class StaleTipError extends ChainError {
  readonly tip: EsploraBlock

  constructor(tip: EsploraBlock, ageSeconds: number, baseUrl: string) {
    super(
      `The newest block Esplora returned from ${baseUrl} is ${ageText(ageSeconds)} behind this computer's clock. Either the server has stopped following the chain, or this computer's clock is wrong.`,
    )
    this.name = 'StaleTipError'
    this.tip = tip
  }
}

export function checkTipAge(tip: EsploraBlock, network: BuildNetwork, baseUrl: string): void {
  if (network === 'regtest') return

  const ageSeconds = Date.now() / 1_000 - tip.medianTime

  if (ageSeconds > maximumTipAgeSeconds) throw new StaleTipError(tip, ageSeconds, baseUrl)
}

function ageText(seconds: number): string {
  const hours = Math.floor(seconds / 3_600)

  if (hours < 48) return `${hours} hours`

  return `${Math.floor(hours / 24).toLocaleString('en-US')} days`
}
