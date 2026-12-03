import { parseHTML } from 'linkedom'
import { h, render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { navigate } from '../src/ui/navigation'
import { CommandPalette, commandPaletteOpen } from '../src/ui/shell/command-palette'

vi.mock('../src/ui/navigation', () => ({ navigate: vi.fn() }))

const { window, document } = parseHTML('<!doctype html><html><body><main></main></body></html>')

Object.assign(globalThis, { window, document })

// The test document's dialogs neither open nor close, and its rows have nowhere to scroll.
Object.assign(window.HTMLElement.prototype, {
  showModal(this: HTMLElement) {
    this.setAttribute('open', '')
  },
  close(this: HTMLElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new window.Event('close'))
  },
  scrollIntoView() {},
})

function root(): Element {
  const main = document.querySelector('main')

  if (!main) throw new Error('The test document has no root')

  return main
}

function field(): Element {
  const input = root().querySelector('input')

  if (!input) throw new Error('The switcher has no field')

  return input
}

function rowNamed(name: string): Element {
  const row = [...root().querySelectorAll('button')].find((button) => button.textContent === name)

  if (!row) throw new Error(`The switcher has no row named ${name}`)

  return row
}

async function press(target: Element, key: string): Promise<void> {
  await act(() => {
    target.dispatchEvent(Object.assign(new window.Event('keydown', { bubbles: true }), { key }))
  })
}

// An account with no wallets yet: the switcher offers its two actions.
describe('the quick switcher', () => {
  beforeEach(async () => {
    vi.mocked(navigate).mockClear()
    commandPaletteOpen.value = true
    await act(() => {
      render(h(CommandPalette, {}), root())
    })
  })

  afterEach(async () => {
    await act(() => {
      render(null, root())
    })
  })

  it('opens the row the arrows chose when Enter is pressed in its field', async () => {
    await press(field(), 'ArrowDown')
    await press(field(), 'Enter')

    expect(vi.mocked(navigate).mock.calls).toEqual([['/new']])
    expect(commandPaletteOpen.value).toBe(false)
  })

  it('leaves Enter on a row to that row, which opens as a button does', async () => {
    await press(rowNamed('New wallet'), 'Enter')

    expect(navigate).not.toHaveBeenCalled()
    expect(commandPaletteOpen.value).toBe(true)
  })

  it('wraps upward from the first row to the last', async () => {
    await press(field(), 'ArrowUp')
    await press(field(), 'Enter')

    expect(vi.mocked(navigate).mock.calls).toEqual([['/new']])
  })

  it('wraps downward from the last row to the first', async () => {
    await press(field(), 'ArrowDown')
    await press(field(), 'ArrowDown')
    await press(field(), 'Enter')

    expect(vi.mocked(navigate).mock.calls).toEqual([['/']])
  })
})
