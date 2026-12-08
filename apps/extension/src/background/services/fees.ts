import { type EsploraClient, type FeeOptions, feeOptionsOf } from '@saffron/chain'
import { checkFeeOptions } from '@saffron/core'
import { buildNetwork } from '../../config/network'
import { chainClients } from './chain-clients'

const inFlight = new Map<string, Promise<FeeOptions>>()

// Share an active Esplora fee-estimates request for the same endpoint without caching past
// settlement, so concurrent popup, side panel and site-send reads hit the server once.
export async function estimateFees(): Promise<FeeOptions> {
  const network = buildNetwork()
  const { endpoints, esplora } = await chainClients(network)
  const key = `${network} ${endpoints.esploraUrl}`
  const existing = inFlight.get(key)

  if (existing) return existing

  const read = fetchFeeOptions(esplora, network).finally(() => {
    if (inFlight.get(key) === read) inFlight.delete(key)
  })

  inFlight.set(key, read)

  return read
}

async function fetchFeeOptions(
  esplora: EsploraClient,
  network: ReturnType<typeof buildNetwork>,
): Promise<FeeOptions> {
  const options = feeOptionsOf(await esplora.feeEstimates(), network)

  checkFeeOptions(options)

  return options
}
