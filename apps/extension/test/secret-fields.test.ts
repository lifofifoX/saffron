import type { HashLock } from '@saffron/miniscript'
import { h } from 'preact'
import { afterEach, describe, expect, it } from 'vitest'
import { useSecrets } from '../src/ui/components/secret-fields'
import { screen, show, typeInto } from './popup-render'

type Path = { pathIndex: number; hashes: HashLock[] }

const lock = (digest: string): HashLock => ({ kind: 'sha256', digest: digest.repeat(64) })
const first: Path = { pathIndex: 1, hashes: [lock('a')] }
const second: Path = { pathIndex: 2, hashes: [lock('b')] }

function Secrets({ path }: { path: Path | null }) {
  return useSecrets(path).fields
}

function secretField(): HTMLInputElement | undefined {
  return screen().querySelector('input') ?? undefined
}

describe("a spend path's secrets", () => {
  afterEach(() => show(null))

  it('keeps what was typed for a path that goes and comes back, as on the way back from Send’s recipient', async () => {
    await show(h(Secrets, { path: first }))
    await typeInto(secretField(), 'typed')
    await show(h(Secrets, { path: null }))

    expect(secretField()).toBeUndefined()

    await show(h(Secrets, { path: first }))

    expect(secretField()?.value).toBe('typed')
  })

  it('empties them for another path, with none between or not', async () => {
    await show(h(Secrets, { path: first }))
    await typeInto(secretField(), 'typed')
    await show(h(Secrets, { path: second }))

    expect(secretField()?.value).toBe('')

    await typeInto(secretField(), 'again')
    await show(h(Secrets, { path: null }))
    await show(h(Secrets, { path: first }))

    expect(secretField()?.value).toBe('')
  })
})
