import { h } from 'preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { loadSettings, setCollections, setToolbarOpens } from '../src/background/services/settings'
import { applyToolbarSurface } from '../src/background/services/surface'
import { resetVault } from '../src/background/services/vault-reset'
import type { Surface } from '../src/shared/surface'
import { HomeScreen } from '../src/ui/pages/popup/home/home-screen'
import { SettingsScreen } from '../src/ui/pages/popup/settings-screen'
import { appState, resetSyncTracking } from '../src/ui/stores/app'
import { surface } from '../src/ui/stores/surface'
import { buttonNamed, click, menuItemNamed, serve, settle, show, walletState } from './popup-render'

function sidePanelButton(): Element | undefined {
  return menuItemNamed('More', 'Open in side panel')
}

describe('the toolbar surface', () => {
  let popups: string[]
  let panelOpens: boolean[]

  beforeEach(() => {
    fakeBrowser.reset()
    popups = []
    panelOpens = []
    vi.spyOn(fakeBrowser.action, 'setPopup').mockImplementation(async ({ popup }) => {
      popups.push(popup)
    })
    Object.assign(fakeBrowser, {
      sidePanel: {
        setPanelBehavior: async ({
          openPanelOnActionClick,
        }: {
          openPanelOnActionClick: boolean
        }) => {
          panelOpens.push(openPanelOnActionClick)
        },
      },
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('opens the popup until the settings choose the side panel', async () => {
    await applyToolbarSurface()
    await setToolbarOpens('side-panel')
    await applyToolbarSurface()

    expect((await loadSettings()).toolbarOpens).toBe('side-panel')
    expect(popups).toEqual(['popup.html', ''])
    expect(panelOpens).toEqual([false, true])
  })

  it('opens the popup again once Saffron is reset, as the settings it leaves say', async () => {
    await setToolbarOpens('side-panel')
    await applyToolbarSurface()
    await resetVault()

    expect((await loadSettings()).toolbarOpens).toBe('popup')
    expect(popups).toEqual(['', 'popup.html'])
    expect(panelOpens).toEqual([true, false])
  })

  it('erases nothing in a reset that could not set the toolbar back', async () => {
    await setToolbarOpens('side-panel')
    await applyToolbarSurface()
    Object.assign(fakeBrowser, {
      sidePanel: {
        setPanelBehavior: async () => {
          throw new Error('No side panel here')
        },
      },
    })

    await expect(resetVault()).rejects.toThrow('No side panel here')
    expect((await loadSettings()).toolbarOpens).toBe('side-panel')
  })

  it('asks nothing of the toolbar in a reset while it opens the popup already', async () => {
    Object.assign(fakeBrowser, { sidePanel: undefined })
    await setCollections(false)
    await resetVault()

    expect(await fakeBrowser.storage.local.get(null)).toEqual({})
    expect(popups).toEqual([])
  })

  it('refuses anything but the popup or the side panel', async () => {
    await expect(setToolbarOpens('window' as Surface)).rejects.toThrow(
      'Choose the popup or the side panel',
    )
  })
})

describe('the side panel in the popup', () => {
  beforeEach(() => {
    fakeBrowser.reset()
    resetSyncTracking()
    appState.value = walletState()
  })

  afterEach(async () => {
    surface.value = 'popup'
    await show(null)
  })

  it('offers the side panel only from the popup', async () => {
    serve(() => 'hold')
    await show(h(HomeScreen, {}))

    expect(sidePanelButton()).toBeDefined()

    surface.value = 'side-panel'
    await settle()

    expect(sidePanelButton()).toBeUndefined()
  })

  it('saves where the toolbar icon opens Saffron', async () => {
    const { requests } = serve(() => ({ ok: true, result: null }))

    await show(h(SettingsScreen, {}))
    await click(buttonNamed('Side panel'))
    await settle()

    expect(requests.filter((request) => request.operation === 'settings.setToolbarOpens')).toEqual([
      expect.objectContaining({ payload: { surface: 'side-panel' } }),
    ])
  })
})
