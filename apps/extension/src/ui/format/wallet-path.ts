import { describeConditions, describeSecrets, describeTimelock } from '@saffron/ui'
import type { ApprovalKey, ApprovalPath } from '../../shared/approval-types'
import type { SoloKey, SoloPath } from '../../shared/wallet-types'

export function keyNameOf(keys: readonly ApprovalKey[], position: number): string {
  return keys.find((key) => key.position === position)?.name ?? ''
}

// One Saffron holding every key a path needs makes it no safer than a single key.
export function describeHeldPaths(descriptions: string[]): string {
  return `This Saffron alone can spend along: ${descriptions.join('; ')}.`
}

// A key that spends alone is said so in Saffron's words, with its name inside the sentence: named
// None or Nobody, it mustn't read as the answer. Keys that spend alone alike share a clause.
export function describeSoloKeys(
  soloKeys: readonly SoloKey[],
  labelOf: (position: number) => string,
): string {
  const alike = new Map<string, string[]>()

  for (const { position, paths } of soloKeys) {
    const when = [...new Set(paths.map(describeSoloPath))].join(', or ')

    alike.set(when, [...(alike.get(when) ?? []), labelOf(position)])
  }

  const clauses = [...alike].map(([when, names]) =>
    names.length === 1
      ? `the key named ${names[0]}, which can spend alone ${when}`
      : `the keys named ${names.join(', ')}, each of which can spend alone ${when}`,
  )

  return `This Saffron doesn't hold ${clauses.join(', or ')}.`
}

// In the words the review's row for the path uses (describeConditions). A secret is said to be one
// whoever made the wallet may know, since that is why its key is listed.
function describeSoloPath(path: SoloPath): string {
  const secrets = describeSecrets(path.hashLocks)
  const waits = [
    describeTimelock(path),
    secrets && `${secrets} that whoever made the wallet may know`,
  ]
    .filter((part) => part !== null)
    .join(', ')

  return waits === '' ? 'now' : waits
}

// A wallet being checked marks the keys Saffron holds wherever a path names them: someone else
// may have named the keys, and a name alone can't say whose a key is.
export function describeWalletPath(
  path: ApprovalPath,
  keys: readonly ApprovalKey[],
  heldKeys: readonly number[] = [],
): string {
  return describeConditions(path, (position) => {
    const name = keyNameOf(keys, position)

    return heldKeys.includes(position) ? `${name} (yours)` : name
  })
}
