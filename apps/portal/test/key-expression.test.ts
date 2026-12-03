import { describe, expect, it } from 'vitest'
import { normalizedKey } from '../src/setup/key-expression'

const xpub =
  'tpubDCyFWFNK7B8U86EyYer1ejGN2fKiQzq5ZV7u2aFmje24AGm9T9fDewjBiPY7Wnws8RoNYUkib22ymsiNxhqSnhxdGSJe5PP6kJgpW4XuQB1'

describe('key expressions', () => {
  it("keeps one spelling: lowercase fingerprint, ' for hardened steps, no ending", () => {
    const canonical = `[4ba43603/87'/1'/0']${xpub}`

    expect(normalizedKey(canonical)).toBe(canonical)
    expect(normalizedKey(`  [4BA43603/87h/1h/0h]${xpub}/<0;1>/*  `)).toBe(canonical)
    expect(normalizedKey(`[4ba43603/87'/1'/0']${xpub}/**`)).toBe(canonical)
  })

  it('refuses a key without its origin', () => {
    expect(normalizedKey(xpub)).toBeNull()
    expect(normalizedKey(`[4ba4360/87'/1'/0']${xpub}`)).toBeNull()
    expect(normalizedKey('')).toBeNull()
  })

  it('refuses a key longer than an event can hold', () => {
    expect(normalizedKey(`[4ba43603${"/1'".repeat(60)}]${xpub}`)).toBeNull()
  })
})
