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

let encoder: TextEncoder | null = null

// What a wallet may keep its answers under: it changes with the applied list and with the rule.
export function versionOf(appliedHash: string): string {
  encoder ??= new TextEncoder()

  const digest = sha256(encoder.encode(`${membershipRuleVersion}:${appliedHash}`))

  return hex.encode(digest).slice(0, 32)
}

// The collection of each inscription asked about, in the order asked. An inscription belongs to a
// collection that lists one of its parents, or that lists a gallery it is an item of. Each query
// binds one value, the IDs as JSON, since a statement takes at most 100.
export function membersOf(sql: SqlStorage, lookups: readonly MemberLookup[]): (string | null)[] {
  const parentSet = new Set<string>()

  for (const lookup of lookups) {
    for (const parent of lookup.parents) parentSet.add(parent)
  }

  const byParent =
    parentSet.size > 0
      ? claimsById(sql.exec<Claim>(claimsByParent, JSON.stringify([...parentSet])).toArray())
      : new Map<string, Claim[]>()
  const parentMatches: (string | null)[] = []
  const unmatchedIds = new Set<string>()

  for (const lookup of lookups) {
    let matched: Claim[] | null = null

    for (const parent of lookup.parents) {
      const claims = byParent.get(parent)

      if (!claims) continue
      if (matched) matched.push(...claims)
      else matched = [...claims]
    }

    if (matched) {
      // A parent collection (rank 0) always beats every gallery collection (rank > 0).
      parentMatches.push(pickCollection(matched))
    } else {
      parentMatches.push(null)
      unmatchedIds.add(lookup.id)
    }
  }

  if (unmatchedIds.size === 0) return parentMatches

  const byItem = claimsById(
    sql.exec<Claim>(claimsByItem, JSON.stringify([...unmatchedIds])).toArray(),
  )

  return lookups.map(
    (lookup, position) => parentMatches[position] ?? pickCollection(byItem.get(lookup.id) ?? []),
  )
}

// One collection for an inscription several claim: a parent's before a gallery's before a
// gallery of galleries', and among equals the slug that sorts first.
export function pickCollection(claims: readonly Omit<Claim, 'id'>[]): string | null {
  let best: Omit<Claim, 'id'> | null = null

  for (const claim of claims) {
    if (!best || claim.rank < best.rank || (claim.rank === best.rank && claim.slug < best.slug)) {
      best = claim
    }
  }

  return best?.slug ?? null
}

function claimsById(claims: readonly Claim[]): Map<string, Claim[]> {
  const byId = new Map<string, Claim[]>()

  for (const claim of claims) {
    const existing = byId.get(claim.id)

    if (existing) existing.push(claim)
    else byId.set(claim.id, [claim])
  }

  return byId
}
