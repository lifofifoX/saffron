import { inscriptionIdPattern } from '@saffron/chain'
import { updateAccountState } from '../state/state-store'
import { loadSettings } from './settings'
import { requireActiveWallet } from './wallets'

// A sender can mail thousands of SVGs that each stall a draw, so only the newest marks are kept. One
// that gives way is drawn again, and marked again, the next time it shows.
export const stalledInscriptionLimit = 500

// A mark belongs to the active wallet on the network Saffron is on, and a new one goes last.
export async function setInscriptionStalled(
  inscriptionId: string,
  stalled: boolean,
): Promise<void> {
  if (!inscriptionIdPattern.test(inscriptionId)) throw new Error('Invalid inscription ID')

  const record = await requireActiveWallet()
  const { network } = await loadSettings()

  await updateAccountState(record.id, network, (accountState) => {
    const others = accountState.stalledInscriptions.filter((marked) => marked !== inscriptionId)

    return {
      ...accountState,
      stalledInscriptions: stalled
        ? [...others, inscriptionId].slice(-stalledInscriptionLimit)
        : others,
    }
  })
}
