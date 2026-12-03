import { h } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Sheet } from '../src/ui/components/sheet'
import { screen, show } from './popup-render'

type Press = { begins: 'page' | 'sheet'; ends: 'page' | 'sheet'; clicks?: number }

// A press on the page under the sheet reaches the dialog itself; one inside it bubbles up from
// what the sheet holds.
async function press(onClose: () => void, { begins, ends, clicks = 1 }: Press): Promise<void> {
  await show(
    h(Sheet, { open: true, title: 'Coin', onClose, children: h('p', null, 'What it holds') }),
  )

  const dialog = screen().querySelector('dialog')
  const held = dialog?.querySelector('p')

  if (!dialog || !held) throw new Error('No sheet')

  const targets = { page: dialog, sheet: held }

  await act(() => {
    targets[begins].dispatchEvent(new window.Event('pointerdown', { bubbles: true }))
    targets[ends].dispatchEvent(new window.Event('pointerup', { bubbles: true }))
    dialog.dispatchEvent(new window.CustomEvent('click', { bubbles: true, detail: clicks }))
  })
}

afterEach(async () => {
  await show(null)
})

describe('a click on the page under a sheet', () => {
  it('closes the sheet when its press began and ended there', async () => {
    const onClose = vi.fn()

    await press(onClose, { begins: 'page', ends: 'page' })

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('leaves it open after a drag that began in the sheet, as one that selects a field does', async () => {
    const onClose = vi.fn()

    await press(onClose, { begins: 'sheet', ends: 'page' })

    expect(onClose).not.toHaveBeenCalled()
  })

  it('leaves it open after a drag that ended in the sheet', async () => {
    const onClose = vi.fn()

    await press(onClose, { begins: 'page', ends: 'sheet' })

    expect(onClose).not.toHaveBeenCalled()
  })

  it('leaves it open for the second click of a double-click, whose first one opened the sheet', async () => {
    const onClose = vi.fn()

    await press(onClose, { begins: 'page', ends: 'page', clicks: 2 })

    expect(onClose).not.toHaveBeenCalled()
  })
})
