import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { showLockState } from '../src/background/services/lock-icon'
import { sessionKeys } from '../src/shared/storage-keys'

const lockedIcons = { 16: '/icon-locked/16.png', 32: '/icon-locked/32.png' }
const openIcons = { 16: '/icon/16.png', 32: '/icon/32.png' }

function watchToolbar() {
  return {
    icon: vi.spyOn(fakeBrowser.action, 'setIcon').mockResolvedValue(undefined),
    title: vi.spyOn(fakeBrowser.action, 'setTitle').mockResolvedValue(undefined),
  }
}

describe('the toolbar icon', () => {
  beforeEach(() => {
    fakeBrowser.reset()
    vi.restoreAllMocks()
  })

  it('is the locked one, with a title that says so, while Saffron is locked', async () => {
    const { icon, title } = watchToolbar()

    await showLockState()

    expect(icon).toHaveBeenCalledWith({ path: lockedIcons })
    expect(title).toHaveBeenCalledWith({ title: 'Saffron (locked)' })
  })

  it('is the normal one once Saffron unlocks, and the locked one again once it locks', async () => {
    const { icon, title } = watchToolbar()

    await showLockState()
    await fakeBrowser.storage.session.set({ [sessionKeys.dataKey]: 'key' })
    await showLockState()

    expect(icon).toHaveBeenLastCalledWith({ path: openIcons })
    expect(title).toHaveBeenLastCalledWith({ title: 'Saffron' })

    await fakeBrowser.storage.session.remove(sessionKeys.dataKey)
    await showLockState()

    expect(icon).toHaveBeenLastCalledWith({ path: lockedIcons })
    expect(icon).toHaveBeenCalledTimes(3)
  })

  it('is loaded once for a state: a service worker that starts again finds it shown', async () => {
    const { icon, title } = watchToolbar()

    await fakeBrowser.storage.session.set({ [sessionKeys.dataKey]: 'key' })
    await showLockState()
    await showLockState()

    expect(icon).toHaveBeenCalledTimes(1)
    expect(title).toHaveBeenCalledTimes(1)
  })

  it('is shown again once Chrome has dropped the session, and the icon with it', async () => {
    const { icon } = watchToolbar()

    await showLockState()
    await fakeBrowser.storage.session.clear()
    await showLockState()

    expect(icon).toHaveBeenCalledTimes(2)
    expect(icon).toHaveBeenLastCalledWith({ path: lockedIcons })
  })

  it('is shown again by the next call when Chrome refused one', async () => {
    const { icon } = watchToolbar()

    icon.mockRejectedValueOnce(new Error('No icon'))

    await expect(showLockState()).rejects.toThrow('No icon')
    await showLockState()

    expect(icon).toHaveBeenCalledTimes(2)
  })

  // Two calls at once would each read the state shown, load an icon and record it, in any order.
  it('is loaded by one call at a time, so the state shown last is the state recorded', async () => {
    const { icon } = watchToolbar()
    let showLocked = (): void => {}

    icon.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          showLocked = resolve
        }),
    )

    const locked = showLockState()

    await vi.waitFor(() => expect(icon).toHaveBeenCalledTimes(1))
    await fakeBrowser.storage.session.set({ [sessionKeys.dataKey]: 'key' })

    const unlocked = showLockState()

    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(icon).toHaveBeenCalledTimes(1)

    showLocked()
    await Promise.all([locked, unlocked])

    expect(icon.mock.calls).toEqual([[{ path: lockedIcons }], [{ path: openIcons }]])
    expect(await fakeBrowser.storage.session.get(sessionKeys.shownLockState)).toEqual({
      [sessionKeys.shownLockState]: 'unlocked',
    })
  })
})
