import { beforeEach, describe, expect, it } from 'vitest'
import { cardDismissed, dismissCard } from '../src/events/dismissed-cards'

beforeEach(() => localStorage.clear())

describe('dismissed cards', () => {
  it('hides a card for one wallet, and only that card', () => {
    dismissCard('key-check', 'author-in-vault')

    expect(cardDismissed('key-check', 'author-in-vault')).toBe(true)
    expect(cardDismissed('key-check', 'author-in-family')).toBe(false)
    expect(cardDismissed('naming', 'author-in-vault')).toBe(false)
  })
})
