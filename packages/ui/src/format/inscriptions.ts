export function inscriptionNoun(count: number): string {
  return count === 1 ? 'inscription' : 'inscriptions'
}

export function describeInscriptions(ids: readonly string[], count: number): string {
  const noun = inscriptionNoun(count)
  const shown = ids.map(shortInscriptionId).join(', ')
  const more = count - ids.length

  if (more <= 0) return `${noun} ${shown}`

  return `${noun} ${shown} and ${more.toLocaleString('en-US')} more`
}

export function shortInscriptionId(id: string): string {
  return `${id.slice(0, 8)}…`
}

// As the gallery titles one: by its number, once ord's is read.
export function inscriptionLabel({ number }: { number: number | null }): string {
  return number === null ? 'Inscription' : `Inscription #${number}`
}

export function moreInscriptionsMessage(count: number): string {
  return `${count.toLocaleString('en-US')} more ${inscriptionNoun(count)} not shown`
}
