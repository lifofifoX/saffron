import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { watchDrafts } from '../src/ui/stores/draft-lifetime'
import { goBack, navigate, resetTo } from '../src/ui/stores/navigation'
import {
  bitcoinDraftKey,
  clearSendDrafts,
  sendDrafts,
  updateDraft,
} from '../src/ui/stores/send-draft'
import { serverDraft } from '../src/ui/stores/server-draft'

// The Ledger tab keeps no popup memory, but its drafts still end with their screens.
describe('draft lifetime', () => {
  let stopWatching: () => void

  beforeEach(() => {
    resetTo({ name: 'home' })
    clearSendDrafts()
    serverDraft.value = null
    stopWatching = watchDrafts()
  })

  afterEach(() => {
    stopWatching()
  })

  it('opens Send empty again after it was left', () => {
    navigate({ name: 'send' })
    updateDraft(bitcoinDraftKey, { recipient: 'bcrt1qrecipient' })
    goBack()

    expect(sendDrafts.value).toEqual({})
  })

  it('drops servers typed in Settings once it is left', () => {
    navigate({ name: 'settings' })
    serverDraft.value = {
      network: 'regtest',
      esploraUrl: 'https://esplora.example.com',
      ordUrl: 'https://ord.example.com',
    }
    goBack()

    expect(serverDraft.value).toBeNull()
  })
})
