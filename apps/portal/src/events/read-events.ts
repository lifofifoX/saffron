import type { PortalSession } from '../account/session'
import { connectWallet } from './wallet-connection'
import type { PostedEvent } from './wallet-events'
import { walletKeys } from './wallet-keys'

// me: the account's own author in the wallet. skipped: events that didn't open or fit the rules.
export type EventsRead = { walletId: string; me: string; events: PostedEvent[]; skipped: number }

// The wallet's events as the relay holds them now, read once and left.
export async function readEvents(secret: string, session: PortalSession): Promise<EventsRead> {
  const keys = await walletKeys(secret)

  return new Promise((resolve, reject) => {
    const events: PostedEvent[] = []
    let skipped = 0
    const connection = connectWallet(keys, session, {
      event: (event, author) => events.push({ author, event }),
      skipped: () => {
        skipped += 1
      },
      ready: (me) => {
        connection.close()
        resolve({ walletId: keys.walletId, me, events, skipped })
      },
      failed: (message) => reject(new Error(message)),
    })
  })
}
