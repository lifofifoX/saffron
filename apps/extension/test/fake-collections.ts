import {
  type CollectionSummary,
  collectionMembersPath,
  collectionsPath,
  type MemberLookup,
} from '@saffron/chain'
import { vi } from 'vitest'
import { collectionsApiFor } from '../src/config/collections'
import type { Settings } from '../src/shared/wallet-types'
import type { FakeChain } from './fake-chain'

export type FakeCollections = ReturnType<typeof installFakeCollections>

type FakeCollection = CollectionSummary & { parent: string }

const apiUrl = collectionsApiFor({ collections: true } as Settings, 'regtest')
const catalogUrl = `${apiUrl}${collectionsPath('regtest')}`
const membersUrl = `${apiUrl}${collectionMembersPath('regtest')}`

// Saffron's collections API as a wallet reads it, in front of the fake chain, which still answers
// every other request. An inscription belongs to the collection that lists one of its parents.
export function installFakeCollections(chain: FakeChain) {
  const collections: FakeCollection[] = []
  const requests: string[] = []
  const asked: MemberLookup[][] = []
  const holds: (() => Promise<void>)[] = []
  const leftOut = new Set<string>()
  let version = 'first'
  let membersVersion: string | null = null
  let floorsAge = 0
  let down = false

  function catalog(): Response {
    return Response.json({
      version,
      asOf: Math.floor(Date.now() / 1_000) - floorsAge,
      collections: collections
        .filter(({ slug }) => !leftOut.has(slug))
        .map(({ parent: _parent, ...summary }) => summary),
    })
  }

  function members(init: RequestInit | undefined): Response {
    const { inscriptions } = JSON.parse(String(init?.body)) as { inscriptions: MemberLookup[] }

    asked.push(inscriptions)

    return Response.json({
      version: membersVersion ?? version,
      members: inscriptions.map(
        ({ parents }) =>
          collections.find((collection) => parents.includes(collection.parent))?.slug ?? null,
      ),
    })
  }

  async function respond(url: string, init?: RequestInit): Promise<Response> {
    if (!url.startsWith(`${apiUrl}/`)) return chain.fetch(url, init)

    requests.push(url)
    await holds.shift()?.()

    if (down) throw new TypeError('Failed to fetch')
    if (url === catalogUrl && init?.method === undefined) return catalog()
    if (url === membersUrl && init?.method === 'POST') return members(init)

    return new Response('Not found', { status: 404 })
  }

  vi.stubGlobal('fetch', vi.fn(respond))

  return {
    requests,
    asked,
    // The inscriptions asked about, over every request.
    askedIds: () => asked.flatMap((inscriptions) => inscriptions.map(({ id }) => id)),
    list(collection: FakeCollection) {
      collections.push(collection)
    },
    setFloor(slug: string, floor: number | null) {
      const collection = collections.find((listed) => listed.slug === slug)

      if (collection) collection.floor = floor
    },
    // The catalog stops listing a collection that members are still answered with.
    leaveOutOfCatalog(slug: string) {
      leftOut.add(slug)
    },
    // A new list, under which earlier answers no longer hold.
    setVersion(next: string) {
      version = next
    },
    // Members answer from another list than the catalog, as when the list changes between the two.
    setMembersVersion(next: string | null) {
      membersVersion = next
    },
    // The API last read its floors this long ago.
    setFloorsAge(seconds: number) {
      floorsAge = seconds
    },
    setDown(isDown: boolean) {
      down = isDown
    },
    // Holds the next request until released. `held` settles once the request arrived.
    hold() {
      let markHeld = () => {}
      let release = () => {}
      const held = new Promise<void>((resolve) => {
        markHeld = resolve
      })
      const opened = new Promise<void>((resolve) => {
        release = resolve
      })

      holds.push(() => {
        markHeld()

        return opened
      })

      return { held, release }
    },
  }
}
