import { type ComponentType, h } from 'preact'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { lazyScreen, loadWhenIdle } from '../src/ui/components/lazy-screen'
import { currentScreen, navigate, resetTo } from '../src/ui/stores/navigation'
import { buttonLabelled, click, idle, screen, settle, show, showBeforeAFrame } from './popup-render'

type Named = { name: string }

function Greeting({ name }: Named) {
  return h('p', null, `Hello ${name}`)
}

async function open(Lazy: ComponentType<Named>): Promise<void> {
  navigate({ name: 'receive' })
  await show(h(Lazy, { name: 'Saffron' }))
  await settle()
}

afterEach(async () => {
  vi.useRealTimers()
  await show(null)
  resetTo({ name: 'home' })
})

describe('a screen that loads when it is first shown', () => {
  it('asks for its code as it is put on the page, and shows before a frame is drawn', async () => {
    vi.useFakeTimers()
    await showBeforeAFrame(
      h(
        lazyScreen<Named>(async () => Greeting),
        { name: 'Saffron' },
      ),
    )

    expect(screen().textContent).toBe('Hello Saffron')
  })

  it('shows the screen with what it was given once its code has loaded', async () => {
    await open(lazyScreen<Named>(async () => Greeting))

    expect(screen().textContent).toBe('Hello Saffron')
  })

  it('draws a load that failed as a page that Back leaves', async () => {
    await open(lazyScreen<Named>(() => Promise.reject(new Error('The page did not load'))))

    expect(screen().querySelector('[role="alert"]')?.textContent).toBe('The page did not load')

    await click(buttonLabelled('Back'))

    expect(currentScreen.value).toEqual({ name: 'home' })
  })

  it('loads the screens named alongside it before it shows, and they then show at once', async () => {
    const Sent = lazyScreen<Named>(async () => Greeting)
    const Review = lazyScreen<Named>(async () => Greeting, { alongside: [Sent] })

    await open(Review)
    await show(null)
    await show(h(Sent, { name: 'again' }))

    expect(screen().textContent).toBe('Hello again')
  })

  it('doesn’t show when a screen named alongside it fails to load', async () => {
    const Sent = lazyScreen<Named>(() => Promise.reject(new Error('The page did not load')))

    await open(lazyScreen<Named>(async () => Greeting, { alongside: [Sent] }))

    expect(screen().querySelector('h1')?.textContent).toBe("Couldn't open this page")
    expect(screen().textContent).not.toContain('Hello')
  })

  it('leaves a load that failed the way it was told to, and says why when that fails', async () => {
    let refused = true
    const left: string[] = []
    const Review = lazyScreen<Named>(() => Promise.reject(new Error('The page did not load')), {
      leave: async () => {
        if (refused) throw new Error('Saffron is locked.')

        left.push('cancelled')
      },
    })

    await open(Review)
    await click(buttonLabelled('Back'))
    await settle()

    expect(left).toEqual([])
    expect(currentScreen.value).toEqual({ name: 'receive' })
    expect(
      [...screen().querySelectorAll('[role="alert"]')].map((alert) => alert.textContent),
    ).toEqual(['The page did not load', 'Saffron is locked.'])

    refused = false
    await click(buttonLabelled('Back'))
    await settle()

    expect(left).toEqual(['cancelled'])
  })

  it('leaves a load that failed once, however often Back is pressed meanwhile', async () => {
    let left = 0
    let finish = () => {}
    const Review = lazyScreen<Named>(() => Promise.reject(new Error('The page did not load')), {
      leave: () => {
        left += 1

        return new Promise<void>((resolve) => {
          finish = resolve
        })
      },
    })

    await open(Review)
    await click(buttonLabelled('Back'))
    await click(buttonLabelled('Back'))
    finish()
    await settle()

    expect(left).toBe(1)
  })

  it('loads again the next time it is shown after a load that failed', async () => {
    let loads = 0
    const Lazy = lazyScreen<Named>(async () => {
      loads += 1

      if (loads === 1) throw new Error('The page did not load')

      return Greeting
    })

    await open(Lazy)
    await show(null)
    await open(Lazy)

    expect(loads).toBe(2)
    expect(screen().textContent).toBe('Hello Saffron')
  })
})

describe('screens whose code loads while the page is idle', () => {
  it('load once the page is idle, and each then shows as it is opened', async () => {
    let loads = 0
    const Lazy = lazyScreen<Named>(async () => {
      loads += 1

      return Greeting
    })

    loadWhenIdle([Lazy])

    expect(loads).toBe(0)

    await idle()
    await show(h(Lazy, { name: 'Saffron' }))

    expect(loads).toBe(1)
    expect(screen().textContent).toBe('Hello Saffron')
  })

  it('load nothing once the page that asked is gone', async () => {
    let loads = 0
    const stop = loadWhenIdle([
      lazyScreen<Named>(async () => {
        loads += 1

        return Greeting
      }),
    ])

    stop()
    await idle()

    expect(loads).toBe(0)
  })

  it('load again as the screen is shown, after a load that failed', async () => {
    let loads = 0
    const Lazy = lazyScreen<Named>(async () => {
      loads += 1

      if (loads === 1) throw new Error('The page did not load')

      return Greeting
    })

    loadWhenIdle([Lazy])
    await idle()
    await open(Lazy)

    expect(loads).toBe(2)
    expect(screen().textContent).toBe('Hello Saffron')
  })
})
