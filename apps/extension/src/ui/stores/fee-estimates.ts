import type { FeeOptions } from '@saffron/chain'
import { endpointsFor } from '../../config/network'
import { browsingSyncMilliseconds } from '../../shared/sync-age'
import { appState, perform } from './app'

type Estimate = { source: string; options: FeeOptions; at: number }
type Reading = { source: string | null; answer: Promise<FeeOptions> }

// Rates read in the last minute from the Esplora in use show at once while fresh ones load.
const freshMilliseconds = 60_000

// Home reads the rates again once they are this old: half the time between its syncs, so every
// sync reads them but the one that follows its opening, and the rates it keeps stay fresh however
// long it is open.
const readAheadMilliseconds = browsingSyncMilliseconds / 2

let last: Estimate | null = null
let reading: Reading | null = null

export function recentFeeOptions(): FeeOptions | null {
  return ratesNoOlderThan(freshMilliseconds)
}

// One read answers everyone who asks while it is under way.
export function estimateFees(): Promise<FeeOptions> {
  const source = currentSource()

  if (reading?.source === source) return reading.answer

  const answer = perform('fees.estimate', null).then((options) => {
    if (source) last = { source, options, at: Date.now() }

    return options
  })
  const started = { source, answer }
  const finish = () => {
    if (reading === started) reading = null
  }

  reading = started
  answer.then(finish, finish)

  return answer
}

// Home reads the rates ahead, as it opens and after its syncs, so Send opens with them. Send shows
// its own failure.
export function prefetchFees(): void {
  if (ratesNoOlderThan(readAheadMilliseconds)) return

  estimateFees().catch(() => undefined)
}

export function forgetFeeEstimates(): void {
  last = null
  reading = null
}

function ratesNoOlderThan(milliseconds: number): FeeOptions | null {
  const source = currentSource()

  if (!last || last.source !== source || Date.now() - last.at > milliseconds) return null

  return last.options
}

function currentSource(): string | null {
  const settings = appState.value?.settings

  if (!settings) return null

  return `${settings.network} ${endpointsFor(settings, settings.network).esploraUrl}`
}
