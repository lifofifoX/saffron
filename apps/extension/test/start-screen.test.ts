import { afterEach, describe, expect, it } from 'vitest'
import { screenStack } from '../src/ui/stores/navigation'
import { resetToStart } from '../src/ui/stores/start-screen'
import { surface } from '../src/ui/stores/surface'
import { clearDraft, walletDraft } from '../src/ui/stores/wallet-draft'

afterEach(() => {
  surface.value = 'popup'
  clearDraft()
})

describe('the start screen', () => {
  it('is Home in the popup', () => {
    resetToStart()

    expect(screenStack.value).toEqual([{ name: 'home' }])
    expect(walletDraft.value).toBeNull()
  })

  it('is Connect a Ledger, with a fresh draft, in the Ledger tab', () => {
    surface.value = 'tab'
    resetToStart()

    expect(screenStack.value).toEqual([{ name: 'connect-ledger' }])
    expect(walletDraft.value?.source).toBe('ledger')
  })
})
