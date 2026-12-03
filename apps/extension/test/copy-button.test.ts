import { CopyButton, CopyValue } from '@saffron/ui'
import { h } from 'preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buttonNamed, click, screen, settle, show } from './popup-render'

let writes: string[]
let refuse: boolean

beforeEach(() => {
  writes = []
  refuse = false
  vi.stubGlobal('navigator', {
    clipboard: {
      writeText: async (text: string) => {
        if (refuse) throw new Error('Document is not focused.')

        writes.push(text)
      },
    },
  })
})

afterEach(async () => {
  await show(null)
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('CopyButton', () => {
  it('says when the clipboard refused the copy', async () => {
    const onCopied = vi.fn()

    refuse = true
    await show(h(CopyButton, { value: 'bcrt1qpayment', label: 'Copy address', onCopied }))
    await click(buttonNamed('Copy address'))
    await settle()

    expect(buttonNamed("Couldn't copy")).toBeDefined()
    expect(onCopied).not.toHaveBeenCalled()
  })

  it('says Copied with a tick, then its label again', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await show(h(CopyButton, { value: 'bcrt1qpayment', label: 'Copy address' }))

    const look = buttonNamed('Copy address')?.className

    await click(buttonNamed('Copy address'))
    await vi.advanceTimersByTimeAsync(0)

    expect(writes).toEqual(['bcrt1qpayment'])
    expect(screen().textContent).toBe('Copied')
    expect(screen().querySelector('svg')).not.toBeNull()
    // The primary one leaves its fill for the moment, so the reply shows at a glance.
    expect(buttonNamed('Copied')?.className).not.toBe(look)

    await vi.advanceTimersByTimeAsync(1500)

    expect(screen().textContent).toBe('Copy address')
    expect(screen().querySelector('svg')).toBeNull()
    expect(buttonNamed('Copy address')?.className).toBe(look)
  })

  it('keeps the look of a quiet one, which only gains the tick', async () => {
    await show(
      h(CopyButton, { value: 'bcrt1qpayment', label: 'Copy', variant: 'secondary', size: 'small' }),
    )

    const look = buttonNamed('Copy')?.className

    await click(buttonNamed('Copy'))
    await settle()

    expect(buttonNamed('Copied')?.className).toBe(look)
    expect(buttonNamed('Copied')?.querySelector('svg')).not.toBeNull()
  })

  it('stops its timer when it leaves the screen', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await show(h(CopyButton, { value: 'bcrt1qpayment', label: 'Copy address' }))
    await click(buttonNamed('Copy address'))
    await vi.advanceTimersByTimeAsync(0)

    expect(vi.getTimerCount()).toBe(1)

    await show(null)

    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('CopyValue', () => {
  function row(): Element | null {
    return screen().querySelector('button')
  }

  it('copies only after what must come first succeeds', async () => {
    const order: string[] = []
    const before = async () => {
      order.push(`before, with ${writes.length} copied`)
    }

    await show(h(CopyValue, { value: 'bcrt1qpayment', label: 'Copy address', before }))
    await click(row() ?? undefined)
    await settle()

    expect(order).toEqual(['before, with 0 copied'])
    expect(writes).toEqual(['bcrt1qpayment'])
    expect(row()?.getAttribute('aria-label')).toBe('Copied')
  })

  it('copies nothing when that fails', async () => {
    const before = async () => {
      throw new Error('Refused')
    }

    await show(h(CopyValue, { value: 'bcrt1qpayment', label: 'Copy address', before }))
    await click(row() ?? undefined)
    await settle()

    expect(writes).toEqual([])
    expect(row()?.textContent).toContain("Couldn't copy")
  })

  it('says it copied only once it has', async () => {
    const onCopied = vi.fn()

    await show(h(CopyValue, { value: 'bcrt1qpayment', label: 'Copy address', onCopied }))
    await click(row() ?? undefined)
    await settle()

    expect(onCopied).toHaveBeenCalledTimes(1)

    refuse = true
    await click(row() ?? undefined)
    await settle()

    expect(onCopied).toHaveBeenCalledTimes(1)
  })

  it('sets its value under a name, and leads with what it is given', async () => {
    await show(
      h(
        CopyValue,
        { value: 'bcrt1qpayment', label: 'Copy address', name: h('b', {}, 'Bitcoin') },
        h('i', {}, 'B'),
      ),
    )

    const column = row()?.querySelector('b')?.parentElement

    expect(row()?.firstElementChild?.tagName).toBe('I')
    expect(column?.className).toContain('flex-col')
    expect(column?.textContent).toBe('Bitcoinbcrt1qpayment')
  })

  it('replies to a copy in its tone, with the tail standing out', async () => {
    const tone = 'text-bitcoin'
    const wash = () => row()?.querySelector('[aria-hidden="true"]:empty')
    const tail = () =>
      [...(row()?.querySelectorAll('span') ?? [])].find((part) => part.textContent === 'qpayment')

    await show(h(CopyValue, { value: 'bcrt1qpayment', label: 'Copy address', tone }))

    expect(wash()).toBeNull()
    expect(tail()?.className).not.toContain('font-semibold')

    await click(row() ?? undefined)
    await settle()

    expect(wash()?.className).toContain(tone)
    expect(tail()?.className).toContain('font-semibold')
    expect(row()?.querySelector('svg')?.parentElement?.className).toContain(tone)
  })

  it('only ticks without a tone, and after a copy that failed', async () => {
    await show(h(CopyValue, { value: 'bcrt1qpayment', label: 'Copy address' }))
    await click(row() ?? undefined)
    await settle()

    expect(row()?.getAttribute('aria-label')).toBe('Copied')
    expect(row()?.querySelector('[aria-hidden="true"]:empty')).toBeNull()

    refuse = true
    await show(null)
    await show(
      h(CopyValue, { value: 'bcrt1qpayment', label: 'Copy address', tone: 'text-bitcoin' }),
    )
    await click(row() ?? undefined)
    await settle()

    expect(row()?.textContent).toContain("Couldn't copy")
    expect(row()?.querySelector('[aria-hidden="true"]:empty')).toBeNull()
  })

  it('stands in a menu as one of its rows', async () => {
    await show(
      h(CopyValue, {
        value: 'bcrt1qpayment',
        label: 'Copy address',
        role: 'menuitem',
        rowClass: 'px-2',
      }),
    )

    expect(row()?.getAttribute('role')).toBe('menuitem')
    expect(row()?.className).toContain('px-2')
    expect(row()?.className).not.toContain('px-4')
  })
})
