import { type FeeOptions, feeOptionsOf } from '@saffron/chain'
import { checkFeeOptions } from '@saffron/core'
import { chainClients } from './chain-clients'
import { loadSettings } from './settings'

export async function estimateFees(): Promise<FeeOptions> {
  const { network } = await loadSettings()
  const { esplora } = await chainClients(network)
  const options = feeOptionsOf(await esplora.feeEstimates(), network)

  checkFeeOptions(options)

  return options
}
