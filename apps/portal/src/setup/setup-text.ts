import {
  type CompileRequest,
  defaultKeyName,
  digestLengths,
  keyNameRule,
  maximumWalletKeys,
  startsAsDescriptor,
} from '@saffron/miniscript'
import { type KeyNames, keyNamesOf, withPlaceholders } from './key-names'

// A wallet's setup is one text: a policy or miniscript with named keys, like pk(Alice), or a
// descriptor with keys as @0, @1… The engine tells which it is. Each key is a slot that members
// fill in.

const maximumSetupTextLength = 10_000

const hashFragments = new RegExp(`\\b(${Object.keys(digestLengths).join('|')})\\(([^()]*)\\)`, 'g')

// A descriptor names its own script type; other texts use the one picked.
export function contextFor(
  text: string,
  picked: CompileRequest['context'],
): CompileRequest['context'] {
  const compact = compactText(text)

  if (!startsAsDescriptor(compact)) return picked

  return compact.startsWith('wsh(') ? 'wsh' : 'tr'
}

export function isDescriptorText(text: string): boolean {
  return startsAsDescriptor(compactText(text))
}

// Each slot's name as the text gives it: a policy names its keys, a descriptor's are unnamed.
export function slotNamesOf(text: string): string[] {
  const compact = compactText(text)
  const { names } = keyNamesOf(compact)

  return names.length > 0 ? names : slotsOf(compact).map(() => '')
}

// What each slot shows: its name, or its letter.
export function slotLabelsOf(names: readonly string[]): string[] {
  return names.map((name, slot) => name || defaultKeyName(slot))
}

export function namesItsKeys(text: string): boolean {
  return keyNamesOf(compactText(text)).names.length > 0
}

// The text the engine compiles, with each named key as its slot's @N.
export function compileTextOf(text: string): string {
  const compact = compactText(text)
  const { names } = keyNamesOf(compact)

  return names.length > 0 ? withPlaceholders(compact, names) : compact
}

export function setupTextProblem(text: string): string | null {
  const compact = compactText(text)

  if (compact === '') return 'Write a policy'
  if (text.length > maximumSetupTextLength) return 'Too long'

  const keyNames = keyNamesOf(compact)
  const problem =
    keyNames.names.length > 0 ? namedKeysProblem(compact, keyNames) : numberedKeysProblem(compact)

  return problem ?? hashProblem(compact)
}

// Policies, miniscript and descriptors have no spaces, so a text written over several lines reads
// the same without them.
function compactText(text: string): string {
  return text.replace(/\s/g, '')
}

// The slots a numbered text uses, which must be @0 to @n-1.
function slotsOf(text: string): number[] {
  return [...new Set([...text.matchAll(/@(\d+)/g)].map((match) => Number(match[1])))].sort(
    (first, second) => first - second,
  )
}

function numberedKeysProblem(text: string): string | null {
  const slots = slotsOf(text)

  if (slots.length === 0) return 'Name the keys, like pk(Alice)'
  if (slots.length > maximumWalletKeys) return `At most ${maximumWalletKeys} keys`

  const missing = slots.findIndex((slot, position) => slot !== position)

  return missing === -1 ? null : `Number keys from @0 without gaps: @${missing} is missing`
}

function namedKeysProblem(text: string, { names, everyKeyNamed }: KeyNames): string | null {
  if (startsAsDescriptor(text)) return 'Write a descriptor’s keys as @0, @1…'
  if (slotsOf(text).length > 0) return 'Name every key or number every key, not both'
  if (!everyKeyNamed) return keyNameRule
  if (names.length > maximumWalletKeys) return `At most ${maximumWalletKeys} keys`

  return null
}

// sipa.be names hashes too, as in sha256(H); a wallet needs the hash itself.
function hashProblem(text: string): string | null {
  for (const [, kind = '', digest = ''] of text.matchAll(hashFragments)) {
    const length = digestLengths[kind as keyof typeof digestLengths]

    if (!/^[0-9a-f]*$/i.test(digest) || digest.length !== length) {
      return `${kind}() takes ${length} hex characters`
    }
  }

  return null
}
