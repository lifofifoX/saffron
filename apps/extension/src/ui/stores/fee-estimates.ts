import type { FeeOptions } from '@saffron/chain'
import { endpointsFor } from '../../config/network'
import { appState, perform } from './app'

type Estimate = { source: string; options: FeeOptions; at: number }

// Rates read in the last minute from the Esplora in use show at once while fresh ones load.
const freshMilliseconds = 60_000

let last: Estimate | null = null

export function recentFeeOptions(): FeeOptions | null {
  const source = currentSource()

  if (!last || last.source !== source || Date.now() - last.at > freshMilliseconds) return null

  return last.options
}

export async function estimateFees(): Promise<FeeOptions> {
  const source = currentSource()
  const options = await perform('fees.estimate', null)

  if (source) last = { source, options, at: Date.now() }

  return options
}

// Home reads the rates ahead, so Send opens with them. Send shows its own failure.
export function prefetchFees(): void {
  estimateFees().catch(() => undefined)
}

export function forgetFeeEstimates(): void {
  last = null
}

function currentSource(): string | null {
  const settings = appState.value?.settings

  if (!settings) return null

  return `${settings.network} ${endpointsFor(settings, settings.network).esploraUrl}`
}
