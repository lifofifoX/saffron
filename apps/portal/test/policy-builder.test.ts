import { parseHTML } from 'linkedom'
import { h, render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { defaultPreset, type PresetSpec, type TemplateKind } from '../src/setup/templates'
import { PolicySentence } from '../src/ui/components/policy-builder'

const { window, document } = parseHTML('<!doctype html><html><body><main></main></body></html>')

Object.assign(globalThis, { window, document })

function root(): Element {
  const main = document.querySelector('main')

  if (!main) throw new Error('The test document has no root')

  return main
}

async function showSpec(spec: PresetSpec): Promise<Element[]> {
  await act(() => {
    render(h(PolicySentence, { spec, onChange: () => {} }), root())
  })

  return [...root().querySelectorAll('[data-testid="policy-path"]')]
}

function show(kind: TemplateKind): Promise<Element[]> {
  return showSpec(defaultPreset(kind))
}

function wordsBetween(): (string | null)[] {
  return [...root().querySelectorAll('li > span[aria-hidden="true"]')].map(
    (word) => word.textContent,
  )
}

describe("a template's spend paths", () => {
  afterEach(async () => {
    await act(() => {
      render(null, root())
    })
  })

  it('stand each in a box of its own, with "or" between them', async () => {
    const paths = await show('recovery')

    expect(paths).toHaveLength(2)
    expect(wordsBetween()).toEqual(['or'])
  })

  it('say when each opens: one any time, the other after a wait it sets', async () => {
    const [anyTime, later] = await show('recovery')

    expect(anyTime?.textContent).toContain('can spendany time')
    expect(anyTime?.querySelector('select')).toBeNull()
    expect(later?.textContent).toContain('can spendafter')
    expect(later?.querySelector('select')?.getAttribute('aria-label')).toBe('Wait')
  })

  it('keep a waiting path apart in every template that has one', async () => {
    for (const kind of ['inheritance', 'recovery', 'decaying'] as const) {
      const paths = await show(kind)

      expect(paths.map((path) => path.querySelector('select') !== null)).toEqual([false, true])
    }
  })

  it('keep a wait counted in blocks with its path, the count and what it comes to together', async () => {
    const preset = defaultPreset('inheritance')

    if (preset.kind !== 'inheritance') throw new Error('Not the inheritance template')

    const [anyTime, later] = await showSpec({ ...preset, waitBlocks: 1000 })
    const count = later?.querySelector('input[aria-label="Wait in blocks"]')

    expect(anyTime?.querySelector('input[aria-label="Wait in blocks"]')).toBeNull()
    expect(count?.getAttribute('value')).toBe('1000')
    expect(count?.parentElement?.textContent).toMatch(/^blocks\(.+\)$/)
  })

  it('leave a policy of one path alone in its box, with no time to tell', async () => {
    const paths = await show('multisig')

    expect(paths).toHaveLength(1)
    expect(paths[0]?.textContent).not.toContain('any time')
    expect(wordsBetween()).toEqual([])
  })
})
