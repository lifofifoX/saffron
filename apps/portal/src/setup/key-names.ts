import { writtenKeyName } from '@saffron/miniscript'

// Policies and miniscript may name their keys, as bitcoin.sipa.be/miniscript does: pk(A),
// multi(2,A,B). Each name is a slot, in the order the text first uses it, and compiles as @0, @1
// and so on. Only these fragments take keys; a name anywhere else reaches the engine as written.
// Texts come here without spaces (compactText in setup-text.ts).

const keyFragments = /\b(pk|pkh|pk_k|pk_h|multi|multi_a)\(([^()]*)\)/g

export type KeyNames = { names: string[]; everyKeyNamed: boolean }

// The keys a text names, in the order it first uses them, and whether it names every key.
export function keyNamesOf(text: string): KeyNames {
  const keys = keyArgumentsOf(text)

  return {
    names: [...new Set(keys.filter((key) => writtenKeyName.test(key)))],
    everyKeyNamed: keys.every((key) => writtenKeyName.test(key)),
  }
}

export function withPlaceholders(text: string, names: readonly string[]): string {
  return text.replace(keyFragments, (_, fragment: string, list: string) => {
    const parts = list
      .split(',')
      .map((part, position) =>
        takesKey(fragment, position) && names.includes(part) ? `@${names.indexOf(part)}` : part,
      )

    return `${fragment}(${parts.join(',')})`
  })
}

function keyArgumentsOf(text: string): string[] {
  return [...text.matchAll(keyFragments)].flatMap(([, fragment = '', list = '']) =>
    list.split(',').filter((_, position) => takesKey(fragment, position)),
  )
}

// multi and multi_a start with how many signatures they need.
function takesKey(fragment: string, position: number): boolean {
  return !fragment.startsWith('multi') || position > 0
}
