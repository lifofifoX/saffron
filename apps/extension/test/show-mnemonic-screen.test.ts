import { h } from 'preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { ShowMnemonicScreen } from '../src/ui/pages/popup/onboarding/show-mnemonic-screen'
import { clearDraft, startDraft, walletDraft } from '../src/ui/stores/wallet-draft'
import { buttonNamed, click, screen, serve, settle, show } from './popup-render'

const mnemonic =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const longMnemonic = `${'abandon '.repeat(23)}art`

function words(): string[] {
  return [...screen().querySelectorAll('[data-testid="mnemonic-word"]')].map(
    (word) => word.textContent ?? '',
  )
}

let copied: string[]

beforeEach(() => {
  copied = []
  vi.stubGlobal('navigator', {
    clipboard: {
      writeText: async (text: string) => {
        copied.push(text)
      },
    },
  })
  startDraft('create', { mnemonic })
})

afterEach(async () => {
  await show(null)
  clearDraft()
  vi.unstubAllGlobals()
})

describe('the recovery phrase screen', () => {
  it('offers to copy the phrase only once it is shown, and has the copy cleared later', async () => {
    fakeBrowser.reset()

    const { requests } = serve(() => ({ ok: true, result: null }))

    await show(h(ShowMnemonicScreen, {}))

    expect(buttonNamed('Copy phrase')).toBeUndefined()

    await click(buttonNamed('Show phrase'))
    await click(buttonNamed('Copy phrase'))
    await settle()

    expect(copied).toEqual([mnemonic])
    expect(requests.map((request) => request.operation)).toEqual(['clipboard.clearLater'])
    expect(buttonNamed('Copied')).toBeDefined()
    expect(screen().textContent).toContain(
      'A copied phrase clears after 60 seconds, but clipboard history and sync can keep it.',
    )
  })

  it('keeps the blurred words out of reach until Show phrase', async () => {
    fakeBrowser.reset()
    serve(() => ({ ok: true, result: null }))
    await show(h(ShowMnemonicScreen, {}))

    const list = () => screen().querySelector('[aria-label="Recovery phrase words"]')

    expect(list()?.hasAttribute('inert')).toBe(true)

    await click(buttonNamed('Show phrase'))

    expect(list()?.hasAttribute('inert')).toBe(false)
  })

  it('makes a 24-word phrase on request, but only while the phrase is hidden', async () => {
    fakeBrowser.reset()

    const { requests } = serve((request) =>
      request.operation === 'wallet.generateMnemonic'
        ? { ok: true, result: { mnemonic: longMnemonic } }
        : { ok: false, error: 'unexpected' },
    )

    await show(h(ShowMnemonicScreen, {}))
    await click(buttonNamed('12 words'))
    expect(requests).toEqual([])

    await click(buttonNamed('24 words'))
    await settle()

    expect(requests.map((request) => request.payload)).toEqual([{ wordCount: 24 }])
    expect(walletDraft.value?.mnemonic).toBe(longMnemonic)
    expect(words()).toHaveLength(24)
    expect(screen().textContent).toContain('Write these 24 words')
    expect(buttonNamed('24 words')?.getAttribute('aria-pressed')).toBe('true')

    await click(buttonNamed('Show phrase'))

    expect(buttonNamed('12 words')).toBeUndefined()
  })
})
