import { useSignal } from '@preact/signals'
import type { MemberStatement } from '@saffron/core'
import { keyNameProblem } from '@saffron/miniscript'
import { useEffect, useMemo, useRef } from 'preact/hooks'
import type { PortalSession } from '../account/session'
import { myKeysOf, rememberMyKey } from '../account/wallet-list'
import { portalOrigin } from '../config'
import { textOf } from '../error-text'
import { addedHereOf } from './added-here'
import { isTransactionEvent } from './transaction-events'
import { connectWallet, type WalletConnection } from './wallet-connection'
import {
  foldEvents,
  holdsKey,
  isMember,
  type MemberEvent,
  type PostedEvent,
  proofPosting,
  provesSlot,
  type SlotKey,
  slotsWithSent,
  type WalletEvent,
  type WalletState,
} from './wallet-events'
import { walletKeys } from './wallet-keys'

export const notMemberMessage =
  "Confirm you hold one of this wallet's keys first: only members propose, sign, cancel and name keys."
export const unprovenSlotMessage =
  "This signature doesn't prove the key in that slot. Pick the key your wallet holds."

export type ConnectionStatus =
  | { kind: 'connecting' }
  | { kind: 'ready' }
  | { kind: 'failed'; message: string }

export type EventLog = {
  status: ConnectionStatus
  state: WalletState
  events: PostedEvent[]
  me: string // this account's name among the wallet's authors, '' until the relay names it
  skipped: number // events that didn't open or fit the rules
  addedHere: ReadonlyMap<number, string> // the key this account added to each slot
  statementFor: (slot: number) => MemberStatement // what a member signs to prove a slot's key
  post: (event: WalletEvent) => Promise<void>
  retry: () => void
}

export function useEventLog(secret: string, session: PortalSession): EventLog {
  const status = useSignal<ConnectionStatus>({ kind: 'connecting' })
  const events = useSignal<PostedEvent[]>([])
  const walletId = useSignal('')
  const me = useSignal('')
  const skipped = useSignal(0)
  const attempt = useSignal(0)
  const connection = useRef<WalletConnection | null>(null)
  const sentKeys = useRef(new Map<number, SlotKey>()) // by slot, until the relay sends them back
  const heldProofs = useRef(new Map<number, MemberEvent>()) // by slot, until the log has its key

  useEffect(() => {
    let current: WalletConnection | null = null
    let left = false
    let replayed: PostedEvent[] | null = [] // the events so far, shown at once when the replay ends

    status.value = { kind: 'connecting' }
    events.value = []
    me.value = ''
    skipped.value = 0
    sentKeys.current = new Map()
    heldProofs.current = new Map()

    walletKeys(secret)
      .then((keys) => {
        if (left) return

        walletId.value = keys.walletId
        current = connectWallet(keys, session, {
          event: (event, author) => {
            if (replayed) {
              replayed.push({ author, event })
              return
            }

            events.value = [...events.value, { author, event }]
          },
          skipped: () => {
            skipped.value += 1
          },
          ready: (author) => {
            events.value = replayed ?? events.value
            replayed = null
            me.value = author
            status.value = { kind: 'ready' }
          },
          failed: (message) => {
            status.value = { kind: 'failed', message }
          },
        })
        connection.current = current
      })
      .catch((error: unknown) => {
        current?.close()
        status.value = { kind: 'failed', message: textOf(error) }
      })

    return () => {
      left = true
      current?.close()
    }
  }, [secret, session, attempt.value])

  const wallet = useMemo(
    () => ({ portal: portalOrigin(), walletId: walletId.value }),
    [walletId.value],
  )
  const state = useMemo(() => foldEvents(events.value, wallet), [events.value, wallet])

  // A proof held behind its key is posted once the log has that key in its slot. With another
  // member's key there first it is dropped, and the slot says that key reached it first.
  useEffect(() => {
    for (const [slot, event] of heldProofs.current) {
      if (!state.slots[slot]) continue

      heldProofs.current.delete(slot)

      if (!provesSlot(state, wallet, { author: me.value, event })) continue

      connection.current?.post(event).catch((error: unknown) => {
        status.value = { kind: 'failed', message: textOf(error) }
      })
    }
  }, [state])

  return {
    status: status.value,
    state,
    events: events.value,
    me: me.value,
    skipped: skipped.value,
    addedHere: addedHereOf(myKeysOf(secret), state.slots),
    statementFor: (slot) => ({ ...wallet, author: me.value, slot }),
    // A wallet's window stays open while the log moves on, so each post is checked against the log
    // as it is now, with the keys this account just sent, not as it was when the page was drawn.
    post: async (event) => {
      if (!connection.current) throw new Error('Not connected')

      const latest = foldEvents(events.value, wallet)
      const slots = slotsWithSent(latest.slots, sentKeys.current)

      if ((isTransactionEvent(event) || event.kind === 'name') && !isMember(latest, me.value)) {
        throw new Error(notMemberMessage)
      }

      if (event.kind === 'member') {
        const claim = { author: me.value, event }
        const posting = proofPosting(latest, sentKeys.current, wallet, claim)

        if (posting === 'refuse') throw new Error(unprovenSlotMessage)

        if (posting === 'hold') {
          heldProofs.current.set(event.slot, event)
          return
        }
      }

      const problem = event.kind === 'name' && keyNameProblem(latest.names, event.slot, event.name)

      if (problem) throw new Error(problem)

      if (event.kind === 'key' && holdsKey(slots, event.key)) {
        throw new Error('This key already fills another slot. Each slot needs a key of its own.')
      }

      await connection.current.post(event)

      if (event.kind !== 'key') return

      sentKeys.current.set(event.slot, { key: event.key, source: event.source })

      if (latest.setup) {
        const myKey = { slot: event.slot, key: event.key }

        await rememberMyKey(secret, latest.setup.name, myKey, session.account)
      }
    },
    retry: () => {
      attempt.value += 1
    },
  }
}
