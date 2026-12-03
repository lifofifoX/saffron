import { sha256 } from '@noble/hashes/sha2.js'
import type { MemberLookup } from '@saffron/chain'
import { hex } from '@scure/base'

// Raised whenever the rule below changes, so every wallet asks again.
const membershipRuleVersion = 1

type Claim = { id: string; slug: string; rank: number }

const claimsByParent = `
  SELECT collection_parents.parent AS id, collections.slug AS slug, collections.rank AS rank
  FROM json_each(?) AS asked
  JOIN collection_parents ON collection_parents.parent = asked.value
  JOIN collections ON collections.slug = collection_parents.slug`

const claimsByItem = `
  SELECT gallery_items.item AS id, collections.slug AS slug, collections.rank AS rank
  FROM json_each(?) AS asked
  JOIN gallery_items ON gallery_items.item = asked.value
  JOIN collection_galleries ON collection_galleries.gallery = gallery_items.gallery
  JOIN collections ON collections.slug = collection_galleries.slug`

// What a wallet may keep its answers under: it changes with the applied list and with the rule.
export function versionOf(appliedHash: string): string {
  const digest = sha256(new TextEncoder().encode(`${membershipRuleVersion}:${appliedHash}`))

  return hex.encode(digest).slice(0, 32)
}

// The collection of each inscription asked about, in the order asked. An inscription belongs to a
// collection that lists one of its parents, or that lists a gallery it is an item of. Each query
// binds one value, the IDs as JSON, since a statement takes at most 100.
export function membersOf(sql: SqlStorage, lookups: readonly MemberLookup[]): (string | null)[] {
  const parents = [...new Set(lookups.flatMap((lookup) => lookup.parents))]
  const ids = [...new Set(lookups.map((lookup) => lookup.id))]
  const byParent = claimsById(sql.exec<Claim>(claimsByParent, JSON.stringify(parents)).toArray())
  const byItem = claimsById(sql.exec<Claim>(claimsByItem, JSON.stringify(ids)).toArray())

  return lookups.map((lookup) =>
    pickCollection([
      ...lookup.parents.flatMap((parent) => byParent.get(parent) ?? []),
      ...(byItem.get(lookup.id) ?? []),
    ]),
  )
}

// One collection for an inscription several claim: a parent's before a gallery's before a
// gallery of galleries', and among equals the slug that sorts first.
export function pickCollection(claims: readonly Omit<Claim, 'id'>[]): string | null {
  const [first] = [...claims].sort(
    (one, other) => one.rank - other.rank || (one.slug < other.slug ? -1 : 1),
  )

  return first?.slug ?? null
}

function claimsById(claims: readonly Claim[]): Map<string, Claim[]> {
  const byId = new Map<string, Claim[]>()

  for (const claim of claims) byId.set(claim.id, [...(byId.get(claim.id) ?? []), claim])

  return byId
}
