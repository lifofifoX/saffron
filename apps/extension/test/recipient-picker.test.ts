import { createStandardAccount, networks, ordinalsAddress } from '@saffron/core'
import { h } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { AddressBookEntry } from '../src/shared/wallet-types'
import { AddressBookScreen } from '../src/ui/pages/popup/address-book/address-book-screen'
import { ContactPickList } from '../src/ui/pages/popup/send/contact-pick-list'
import { SendScreen } from '../src/ui/pages/popup/send/send-screen'
import { appState, resetSyncTracking } from '../src/ui/stores/app'
import { currentScreen, navigate, resetTo } from '../src/ui/stores/navigation'
import { clearSendDrafts } from '../src/ui/stores/send-draft'
import {
  buttonNamed,
  click,
  feeOptions,
  fieldLabelled,
  regtestRecipient,
  screen,
  serve,
  settle,
  show,
  typeInto,
  walletState,
} from './popup-render'

const alice: AddressBookEntry = {
  id: 'alice',
  name: 'Alice',
  bitcoinAddress: regtestRecipient,
  ordinalsAddress: null,
  createdAt: 1,
}
const protectedAddress = ordinalsAddress(
  createStandardAccount(new Uint8Array(32).fill(1), networks.regtest),
  0,
).address

const bob: AddressBookEntry = {
  ...alice,
  id: 'bob',
  name: 'Bob',
  bitcoinAddress: null,
  ordinalsAddress: protectedAddress,
}

beforeEach(() => {
  fakeBrowser.reset()
  resetSyncTracking()
  resetTo({ name: 'home' })
  appState.value = { ...walletState(), addressBook: [alice, bob] }
})

afterEach(async () => {
  await show(null)
  clearSendDrafts()
  resetTo({ name: 'home' })
})

describe('external contacts', () => {
  it('fills only the recipient field of the current Bitcoin draft', async () => {
    serve((request) =>
      request.operation === 'fees.estimate' ? { ok: true, result: feeOptions } : 'hold',
    )
    await show(h(SendScreen, {}))
    await typeInto(fieldLabelled('Amount'), '0.001')
    await click(buttonNamed('Choose contact'))
    const rows = screen().querySelectorAll('ul[aria-label="Address book"] button')
    expect(rows).toHaveLength(1)
    expect(rows[0]?.textContent).toContain('Alice')
    await click(rows[0])
    expect(fieldLabelled('Recipient address')?.value).toBe(alice.bitcoinAddress)
    expect(fieldLabelled('Amount')?.value).toBe('0.001')
  })

  it('lists only protected addresses for inscriptions and filters by the offered address', async () => {
    const onPick = vi.fn()
    await show(
      h(ContactPickList, { kind: 'inscription', query: protectedAddress.slice(-8), onPick }),
    )
    const rows = screen().querySelectorAll('li button')
    expect(rows).toHaveLength(1)
    expect(rows[0]?.textContent).toContain('Bob')
    await click(rows[0])
    expect(onPick).toHaveBeenCalledWith(bob.ordinalsAddress)
    await show(h(ContactPickList, { kind: 'inscription', query: 'Alice', onPick }))
    expect(screen().querySelector('li button')).toBeNull()
  })

  it('edits an existing contact in Address book and keeps the other lane optional', async () => {
    serve(() => ({ ok: true, result: { kind: 'ok' } }))
    navigate({ name: 'address-book' })
    await show(h(AddressBookScreen, {}))
    await click(screen().querySelector('ul[aria-label="Saved contacts"] li button') ?? undefined)
    expect(currentScreen.value.name).toBe('address-book')
    expect(fieldLabelled('Name')?.value).toBe('Alice')
    expect(fieldLabelled('Bitcoin address')?.value).toBe(alice.bitcoinAddress)
    expect(fieldLabelled('Protected address')?.value).toBe('')
  })

  it('clears a syntax error when an address is emptied and shows a duplicate check notice', async () => {
    serve((request) =>
      request.operation === 'addressBook.checkAddress'
        ? { ok: true, result: { kind: 'duplicate', contactName: 'Alice' } }
        : 'hold',
    )
    navigate({ name: 'address-book' })
    await show(h(AddressBookScreen, {}))
    await click(buttonNamed('Add contact'))

    const bitcoinField = fieldLabelled('Bitcoin address')

    await typeInto(bitcoinField, 'not-an-address')
    await act(() => {
      bitcoinField?.dispatchEvent(new window.Event('blur'))
    })
    expect(screen().textContent).toContain('Not a valid Bitcoin address')

    await typeInto(bitcoinField, '')
    await typeInto(bitcoinField, 'b')
    expect(screen().textContent).not.toContain('Not a valid Bitcoin address')

    await typeInto(bitcoinField, regtestRecipient)
    await settle()
    expect(screen().textContent).toContain('This address is already saved as Alice.')
  })

  it('pluralizes the lookalike confirmation when both addresses resemble saved ones', async () => {
    serve((request) =>
      request.operation === 'addressBook.checkAddress'
        ? {
            ok: true,
            result: {
              kind: 'lookalike',
              similar: regtestRecipient,
              similarLabel: 'Alice',
              similarIsOwn: false,
            },
          }
        : 'hold',
    )
    navigate({ name: 'address-book' })
    await show(h(AddressBookScreen, {}))
    await click(buttonNamed('Add contact'))

    await typeInto(fieldLabelled('Bitcoin address'), regtestRecipient)
    await settle()
    expect(screen().textContent).toContain('I checked this address')

    await typeInto(fieldLabelled('Protected address'), protectedAddress)
    await settle()
    expect(screen().textContent).toContain('I checked these addresses')
  })
})
