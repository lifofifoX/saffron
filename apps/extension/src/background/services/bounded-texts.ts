// Texts by key, held up to a number of characters together: the oldest are dropped to make room
// for a new one, and one longer than the limit alone is never held.
export function boundedTexts(maximumCharacters: number) {
  const texts = new Map<string, string>()
  let characters = 0

  return {
    get: (key: string): string | undefined => texts.get(key),

    keep(key: string, text: string): void {
      if (texts.has(key) || text.length > maximumCharacters) return

      for (const [oldKey, oldText] of texts) {
        if (characters + text.length <= maximumCharacters) break

        texts.delete(oldKey)
        characters -= oldText.length
      }

      texts.set(key, text)
      characters += text.length
    },

    clear(): void {
      texts.clear()
      characters = 0
    },
  }
}
