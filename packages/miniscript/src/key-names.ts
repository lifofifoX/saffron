import { templateKeyPlaceholders } from './layout'
import { maximumKeyNameLength } from './limits'
import type { WalletAnalysis } from './types'

// A key's name in a wallet, like Cold or Alice, by its position in WalletAnalysis.keys. Taproot's
// unspendable key has none, and neither has a key nobody named: that one shows as its letter among
// the keys that sign, Key A for the first, Key B for the next.

export { maximumKeyNameLength }

const nameShape = `[A-Za-z][A-Za-z0-9_]{0,${maximumKeyNameLength - 1}}`

// What namedScript writes for Taproot's unspendable key. A key named so, in any case, would read
// as one nobody holds, so no key takes the name.
const unspendableName = 'unspendable'

// A name a policy can write as a key, like pk(Alice).
export const writtenKeyName = new RegExp(`^(?!${unspendableName}$)${nameShape}$`, 'i')

// A name stored data may hold: one from before the unspendable key's name was kept from keys still
// reads, and shows as no name (keptKeyName).
const storedKeyName = new RegExp(`^${nameShape}$`)

export const keyNameRule = `Key names start with a letter, up to ${maximumKeyNameLength} letters, digits or _`

function unspendableNameMessage(name: string): string {
  return `No key can be named ${name}: that is how Taproot's unspendable key is written`
}

// What a key nobody named shows as, and what older backups and wallets kept for one: Key @1.
const shownName = /^Key ([A-Z]{1,2}|@\d{1,4})$/

export function defaultKeyName(index: number): string {
  return `Key ${letters(index)}`
}

// A name as kept: one only shown for a key nobody named is no name, and neither is the unspendable
// key's.
export function keptKeyName(name: string): string {
  return shownName.test(name) || isUnspendableName(name) ? '' : name
}

function isUnspendableName(name: string): boolean {
  return name.toLowerCase() === unspendableName
}

// Names as kept, each for one key: a name an earlier key has is no name. Names taken from a backup
// or a site are refused for that (checkKeyNames); this reads the ones a wallet already has.
export function distinctKeyNames(names: readonly string[]): string[] {
  const kept = names.map(keptKeyName)

  return kept.map((name, position) => (kept.indexOf(name) === position ? name : ''))
}

// The name each key shows: its own, or its letter.
export function shownKeyNames(
  analysis: Pick<WalletAnalysis, 'keys'>,
  names: readonly string[],
): string[] {
  let index = 0

  return analysis.keys.map((key, position) => {
    if (key.unspendable) return ''

    const shown = keptKeyName(names[position] ?? '') || defaultKeyName(index)

    index += 1

    return shown
  })
}

// Why a key can't take a name, or null when it can: names are written as a policy writes keys, and
// no two keys share one.
export function keyNameProblem(
  names: readonly string[],
  position: number,
  name: string,
): string | null {
  if (isUnspendableName(name)) return unspendableNameMessage(name)
  if (!writtenKeyName.test(name)) return keyNameRule
  if (names.some((other, index) => index !== position && other === name)) {
    return `Another key is already named ${name}`
  }

  return null
}

// A key name from the name of the wallet that holds the key, like Wallet1 from Wallet 1: its words
// joined, each starting with a capital, cut to the longest name. Null when it doesn't start with a
// letter.
export function keyNameFromWalletName(walletName: string): string | null {
  const words = walletName.match(/[A-Za-z0-9]+/g) ?? []
  const name = words
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join('')
    .slice(0, maximumKeyNameLength)

  return writtenKeyName.test(name) ? name : null
}

// A key nobody named takes the name of the wallet that holds it, once: a second key from the same
// wallet gets _2, and so on. A key no wallet holds, or one whose wallet's name makes no key name,
// stays unnamed. The names of the user's own wallets (ownWallets: every one, not only those that
// hold a key here) are kept for the keys those wallets hold: on a key none of them holds, such a
// name would read as the user's own, so that key shows as unnamed. Names can't be told from every
// look-alike, so what shows a wallet for checking marks the held keys too.
export function keyNamesFromHolders(
  analysis: Pick<WalletAnalysis, 'keys'>,
  names: readonly string[],
  holderOf: (position: number) => string | null,
  ownWallets: readonly string[] = [],
): string[] {
  const holders = analysis.keys.flatMap((_, position) => holderOf(position) ?? [])
  const ownNames = [...holders, ...ownWallets].flatMap(
    (wallet) => keyNameFromWalletName(wallet) ?? [],
  )
  const kept = distinctKeyNames(analysis.keys.map((_, position) => names[position] ?? '')).map(
    (name, position) =>
      holderOf(position) === null && ownNames.some((own) => readsAsName(name, own)) ? '' : name,
  )
  const used = new Set(kept.filter(Boolean))

  return analysis.keys.map((key, position) => {
    const name = kept[position] ?? ''

    if (key.unspendable || name) return name

    const holder = holderOf(position)
    const base = holder === null ? null : keyNameFromWalletName(holder)

    if (base === null) return ''

    for (let count = 1; ; count++) {
      const suffix = count === 1 ? '' : `_${count}`
      const candidate = `${base.slice(0, maximumKeyNameLength - suffix.length)}${suffix}`

      if (used.has(candidate)) continue

      used.add(candidate)

      return candidate
    }
  })
}

// Whether a name reads as a wallet's own key name: the same but for case and underscores, or the
// same with numbers after it, as that wallet's second key takes one (Hot_2, the name cut to leave
// room for the number). Every place the number could start is tried, since underscores may sit
// inside the name too.
function readsAsName(name: string, own: string): boolean {
  const plain = (text: string) => text.replaceAll('_', '').toLowerCase()
  const wanted = plain(own)

  return Array.from({ length: name.length + 1 }, (_, cut) => cut).some((cut) => {
    const stem = plain(name.slice(0, cut))
    const number = name.slice(cut)

    if (!/^(_[_0-9]*)?$/.test(number)) return false
    if (stem === wanted) return true

    const cutToFit = number !== '' && name.length === maximumKeyNameLength

    return cutToFit && stem !== '' && wanted.startsWith(stem)
  })
}

// A written name, a shown one, or none, so a name can't pass for script text or reorder what's
// around it.
export function isKeyName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    (value === '' || storedKeyName.test(value) || shownName.test(value))
  )
}

// The wallet's template with each key written as its name, like tr(Cold,and_v(v:pk(Hot),older(10))),
// so a person can read the script.
export function namedScript(analysis: WalletAnalysis, names: readonly string[]): string {
  const shown = shownKeyNames(analysis, names)

  return analysis.walletPolicy.template.replace(templateKeyPlaceholders(), (_, written: string) => {
    const position = Number(written)

    return analysis.keys[position]?.unspendable ? 'unspendable' : (shown[position] ?? '')
  })
}

// Names must cover the wallet's keys one for one, so a name never lands on another key, and must
// be names a key could be given here: a backup or a site may have written them.
export function checkKeyNames(names: readonly string[], analysis: WalletAnalysis): void {
  if (names.length !== analysis.keys.length || !names.every(isKeyName)) {
    throw new Error(`Name each of the wallet's ${analysis.keys.length} keys`)
  }

  const problem = keyNamesProblem(names)

  if (problem) throw new Error(problem)
}

// Why these names can't be a wallet's, or null: no key goes by the unspendable key's name, and no
// two keys share one.
export function keyNamesProblem(names: readonly string[]): string | null {
  const unspendable = names.find(isUnspendableName)

  if (unspendable !== undefined) return unspendableNameMessage(unspendable)

  const kept = names.map(keptKeyName).filter(Boolean)
  const repeated = kept.find((name, position) => kept.indexOf(name) !== position)

  return repeated === undefined ? null : `Two keys are named ${repeated}`
}

// A, B, … Z, then AA, AB, as spreadsheet columns go.
function letters(index: number): string {
  const letter = String.fromCharCode(65 + (index % 26))

  return index < 26 ? letter : `${letters(Math.floor(index / 26) - 1)}${letter}`
}
