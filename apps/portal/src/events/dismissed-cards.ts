// The cards this browser was told to stop showing in a wallet, by the account's name in it. It
// only hides a card, so it isn't secret.
type Card = 'naming' | 'key-check'

const storageKeys: Record<Card, string> = {
  naming: 'saffron-portal-naming-dismissed',
  'key-check': 'saffron-portal-key-check-dismissed',
}

export function cardDismissed(card: Card, author: string): boolean {
  return dismissed(card).includes(author)
}

export function dismissCard(card: Card, author: string): void {
  localStorage.setItem(storageKeys[card], JSON.stringify([...dismissed(card), author]))
}

function dismissed(card: Card): string[] {
  const stored: unknown = JSON.parse(localStorage.getItem(storageKeys[card]) ?? '[]')

  return Array.isArray(stored) ? stored.filter((entry) => typeof entry === 'string') : []
}
