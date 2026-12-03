import { activeSite, disconnectSite } from './connections'
import { announceDisconnect } from './site-events'

// The popup's list: sites connected to the active wallet on Saffron's network.
export async function connectedSites(): Promise<string[]> {
  return (await activeSite()).sites
}

export async function disconnectActiveSite(origin: string): Promise<void> {
  const { record, network } = await activeSite()

  if (!record) throw new Error('Add a wallet first')

  await disconnectSite(record.id, network, origin)
  await announceDisconnect(origin)
}
