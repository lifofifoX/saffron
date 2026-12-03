import type { PortalSession } from '../account/session'
import { connectWallet } from './wallet-connection'
import { parseWalletEvent, type WalletEvent } from './wallet-events'
import { walletKeys } from './wallet-keys'

export const otherEchoMessage = "The relay sent back an event this portal didn't post"
export const unconfirmedWalletMessage = "The relay didn't confirm the new wallet. Try again."

// The keepalive holds the socket open, so a relay that never sends an event back would leave the
// page waiting.
const confirmMilliseconds = 30_000

// Claims a new wallet at the relay with its first events, a setup and maybe keys (and optional
// author-dependent events such as a member proof once the relay names the account's author), and
// returns once the relay has stored them all. They go one at a time, so the relay keeps their
// order, and each must come back as it was posted.
export async function createWallet(
  secret: string,
  session: PortalSession,
  events: readonly WalletEvent[],
  afterReady?: (author: string) => Promise<readonly WalletEvent[]>,
): Promise<void> {
  const keys = await walletKeys(secret)

  await new Promise<void>((resolve, reject) => {
    let expected: readonly WalletEvent[] | null = null
    let stored = 0
    let finished = false
    const finish = () => {
      finished = true
      clearTimeout(deadline)
      connection.close()
    }
    const stop = (error: unknown) => {
      if (finished) return

      finish()
      reject(error)
    }
    const connection = connectWallet(keys, session, {
      ready: (author) => {
        void (async () => {
          const extra = afterReady ? await afterReady(author) : []

          if (finished) return

          expected = [...events, ...extra]

          if (expected.length === 0) {
            finish()
            resolve()
            return
          }

          for (const event of expected) {
            if (finished) return

            await connection.post(event)
          }
        })().catch(stop)
      },
      event: (received) => {
        if (finished) return

        if (
          !expected ||
          JSON.stringify(parseWalletEvent(expected[stored])) !== JSON.stringify(received)
        ) {
          stop(new Error(otherEchoMessage))
          return
        }

        stored += 1

        if (stored < expected.length) return

        finish()
        resolve()
      },
      skipped: () => stop(new Error("The relay sent back an event the portal can't read")),
      failed: (message) => stop(new Error(message)),
    })
    const deadline = setTimeout(
      () => stop(new Error(unconfirmedWalletMessage)),
      confirmMilliseconds,
    )
  })
}
