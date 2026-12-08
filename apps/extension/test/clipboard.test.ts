import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import {
  clearClipboard,
  clearClipboardAlarm,
  clearClipboardIfPending,
  clearClipboardLater,
} from '../src/background/services/clipboard'
import { lock } from '../src/background/services/session'
import { clearClipboardMessage, clipboardClearSeconds } from '../src/shared/clipboard'

const offscreen = {
  createDocument: vi.fn(async () => undefined),
  closeDocument: vi.fn(async () => undefined),
}

function offscreenAnswers(answer: unknown) {
  return vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockResolvedValue(answer as never)
}

describe('clearing a copied recovery phrase', () => {
  beforeEach(() => {
    fakeBrowser.reset()
    Object.assign(fakeBrowser, { offscreen })
    offscreen.createDocument.mockClear()
    offscreen.closeDocument.mockClear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it(`schedules the clipboard to clear ${clipboardClearSeconds} seconds after a copy`, async () => {
    const before = Date.now()

    await clearClipboardLater()

    const alarm = await fakeBrowser.alarms.get(clearClipboardAlarm)

    expect(alarm?.scheduledTime).toBeGreaterThanOrEqual(before + clipboardClearSeconds * 1000)
    expect(alarm?.scheduledTime).toBeLessThanOrEqual(Date.now() + clipboardClearSeconds * 1000)
  })

  it('leaves the clipboard alone when nothing was copied', async () => {
    await clearClipboardIfPending()

    expect(offscreen.createDocument).not.toHaveBeenCalled()
  })

  it('clears at once when asked and cancels any pending alarm', async () => {
    const sendMessage = offscreenAnswers(true)

    await clearClipboardLater()
    await clearClipboard()

    expect(sendMessage).toHaveBeenCalledWith({ type: clearClipboardMessage })
    expect(offscreen.closeDocument).toHaveBeenCalledOnce()
    expect(await fakeBrowser.alarms.get(clearClipboardAlarm)).toBeUndefined()
  })

  it('clears at once when Saffron locks, through a page it closes again', async () => {
    const sendMessage = offscreenAnswers(true)

    await clearClipboardLater()
    await lock()
    await vi.waitFor(() => expect(offscreen.closeDocument).toHaveBeenCalled())

    expect(sendMessage).toHaveBeenCalledWith({ type: clearClipboardMessage })
    expect(await fakeBrowser.alarms.get(clearClipboardAlarm)).toBeUndefined()
  })

  it('fails when the offscreen page could not clear it, and still closes the page', async () => {
    offscreenAnswers(false)

    await clearClipboardLater()
    await expect(clearClipboardIfPending()).rejects.toThrow('could not clear the clipboard')
    expect(offscreen.closeDocument).toHaveBeenCalled()
  })

  it('clears the clipboard in the offscreen page only for non-tab messages from this extension', async () => {
    vi.resetModules()

    let listener:
      | ((
          message: unknown,
          sender: { id?: string; tab?: { id: number } },
          sendResponse: (answer: unknown) => void,
        ) => unknown)
      | undefined
    vi.spyOn(fakeBrowser.runtime.onMessage, 'addListener').mockImplementation((fn) => {
      listener = fn as typeof listener
    })

    let onCopy:
      | ((event: {
          clipboardData?: { setData: (type: string, data: string) => void }
          preventDefault: () => void
        }) => void)
      | undefined
    const setData = vi.fn()
    const preventDefault = vi.fn()
    const execCommand = vi.fn(() => {
      onCopy?.({ clipboardData: { setData }, preventDefault })
      return true
    })
    vi.stubGlobal('document', {
      addEventListener: vi.fn((_type: string, fn: typeof onCopy) => {
        onCopy = fn
      }),
      execCommand,
    })

    await import('../src/entrypoints/offscreen/main')

    const sendResponse = vi.fn()

    expect(
      listener?.(
        { type: clearClipboardMessage },
        { id: fakeBrowser.runtime.id, tab: { id: 1 } },
        sendResponse,
      ),
    ).toBe(false)
    expect(
      listener?.({ type: clearClipboardMessage }, { id: 'other-extension' }, sendResponse),
    ).toBe(false)
    expect(execCommand).not.toHaveBeenCalled()
    expect(sendResponse).not.toHaveBeenCalled()

    expect(
      listener?.({ type: clearClipboardMessage }, { id: fakeBrowser.runtime.id }, sendResponse),
    ).toBe(true)
    expect(execCommand).toHaveBeenCalledWith('copy')
    expect(setData).toHaveBeenCalledWith('text/plain', '')
    expect(preventDefault).toHaveBeenCalledOnce()
    expect(sendResponse).toHaveBeenCalledWith(true)
  })
})
