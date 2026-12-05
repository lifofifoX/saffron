import { signal } from '@preact/signals'
import { Notice } from '@saffron/ui'
import type { ComponentType } from 'preact'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { errorMessage } from '../stores/app'
import { Screen } from './screen'

type Loadable = { load: () => Promise<void> }

export type LazyScreen<Props> = ComponentType<Props> & Loadable

type LazyScreenOptions = {
  // screens whose code loads with this one's, so none of them can fail to load once this one shows
  alongside?: readonly Loadable[]
  // what Back does on the page a failed load shows, where that isn't just the screen before
  leave?: () => Promise<void>
}

// How many of the screens on the page are still loading their code, and so have drawn nothing. A
// page's first render is the first with none.
export const loadingScreens = signal(0)

// A screen whose code loads when it is first shown, so a page that opens parses only the screens
// it starts on. A load that fails is drawn as a page of its own, so Back leaves it, and the screen
// loads again the next time it is shown.
export function lazyScreen<Props extends object>(
  load: () => Promise<ComponentType<Props>>,
  { alongside = [], leave }: LazyScreenOptions = {},
): LazyScreen<Props> {
  let loaded: ComponentType<Props> | null = null
  let loading: Promise<ComponentType<Props>> | null = null

  function loadOnce(): Promise<ComponentType<Props>> {
    loading ??= Promise.all([load(), ...alongside.map((screen) => screen.load())])
      .then(([resolved]) => {
        loaded = resolved
        return resolved
      })
      .catch((error) => {
        loading = null
        throw error
      })

    return loading
  }

  function LazyScreen(props: Props) {
    const [Component, setComponent] = useState<ComponentType<Props> | null>(() => loaded)
    const [loadError, setLoadError] = useState<string | null>(null)
    const loadingCode = !Component && !loadError

    // Counted as the screen is put on the page, before any effect that marks a first render runs.
    useLayoutEffect(() => {
      if (!loadingCode) return

      loadingScreens.value += 1

      return () => {
        loadingScreens.value -= 1
      }
    }, [loadingCode])

    // The code is asked for as the screen is put on the page, not a paint later.
    useLayoutEffect(() => {
      if (loaded) {
        if (Component !== loaded) setComponent(() => loaded)
        return
      }

      let current = true

      loadOnce()
        .then((resolved) => {
          if (current) setComponent(() => resolved)
        })
        .catch((error) => {
          if (current) setLoadError(errorMessage(error))
        })

      return () => {
        current = false
      }
    }, [])

    if (loadError) return <FailedLoad message={loadError} leave={leave ?? null} />

    return Component ? <Component {...props} /> : null
  }

  return Object.assign(LazyScreen, {
    load: async () => {
      await loadOnce()
    },
  })
}

// Loads screens' code across idle slices while budget remains, yielding to the next idle callback
// if frame headroom is tight so preloading never stalls interaction.
// A load that fails here says so when its screen is shown, which loads it again.
export function loadWhenIdle(screens: readonly Loadable[]): () => void {
  if (screens.length === 0) return () => undefined

  let cancelled = false
  let index = 0
  let idle = 0

  const step = (deadline?: IdleDeadline) => {
    if (cancelled || index >= screens.length) return

    do {
      const screen = screens[index]
      index += 1
      screen?.load().catch(() => undefined)
    } while (!cancelled && index < screens.length && (!deadline || deadline.timeRemaining() > 2))

    if (!cancelled && index < screens.length) idle = requestIdleCallback(step)
  }

  idle = requestIdleCallback(step)

  return () => {
    cancelled = true
    cancelIdleCallback(idle)
  }
}

function FailedLoad({ message, leave }: { message: string; leave: (() => Promise<void>) | null }) {
  const [leaveError, setLeaveError] = useState<string | null>(null)
  // One leave at a time: a second press while the first is on its way does nothing.
  const leaving = useRef(false)
  const title = "Couldn't open this page"

  if (!leave) {
    return (
      <Screen title={title}>
        <Notice>{message}</Notice>
      </Screen>
    )
  }

  return (
    <Screen
      title={title}
      error={leaveError}
      onBack={() => {
        if (leaving.current) return

        leaving.current = true
        leave().catch((error) => {
          leaving.current = false
          setLeaveError(errorMessage(error))
        })
      }}
    >
      <Notice>{message}</Notice>
    </Screen>
  )
}
