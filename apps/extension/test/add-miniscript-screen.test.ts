import { h } from 'preact'
import { afterEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { ImportReview } from '../src/shared/approval-types'
import type { SoloKey } from '../src/shared/wallet-types'
import { AddMiniscriptScreen } from '../src/ui/pages/popup/add-miniscript-screen'
import { appState } from '../src/ui/stores/app'
import {
  buttonLabelled,
  buttonNamed,
  click,
  inputEvent,
  screen,
  serve,
  settle,
  show,
  submitEvent,
  walletState,
} from './popup-render'

const ownKey =
  "[4ba43603/87'/1'/0']tpubDCyFWFNK7B8U86EyYer1ejGN2fKiQzq5ZV7u2aFmje24AGm9T9fDewjBiPY7Wnws8RoNYUkib22ymsiNxhqSnhxdGSJe5PP6kJgpW4XuQB1"
const otherKey = ownKey.replace('4ba43603', '0f0e0d0c')
const backup = { inscriptionId: `${'a'.repeat(64)}i0`, name: 'Family vault', text: 'sealed backup' }
const pasted = 'pasted descriptor'

function reviewOf(problem: string | null, soloKeys: SoloKey[] = []): ImportReview {
  return {
    name: 'Family vault',
    keys: [
      { position: 0, expression: ownKey, name: 'First' },
      { position: 1, expression: otherKey, name: 'Bob' },
    ],
    heldKeys: [0],
    paths: [{ signers: [{ threshold: 2, keys: [0, 1] }], older: null, after: null, hashLocks: 0 }],
    heldPaths: [],
    soloKeys,
    addresses: { ordinals: 'bcrt1pordinals', payment: 'bcrt1qpayment' },
    ownKeys: [0],
    problem,
  }
}

// Bob's key, which Saffron doesn't hold, spending alone along a path with this many hash locks.
function bobAlone(hashLocks: number): SoloKey[] {
  return [{ position: 1, paths: [{ older: null, after: null, hashLocks }] }]
}

// The screen, with the review answering this, or refusing with this message.
async function showScreen(review: ImportReview | string) {
  fakeBrowser.reset()
  appState.value = walletState()

  const backend = serve((request) => {
    if (request.operation === 'miniscript.backupsOnChain') {
      return { ok: true, result: { backups: [backup], portal: 'https://portal.example' } }
    }
    if (request.operation === 'miniscript.review') {
      return typeof review === 'string'
        ? { ok: false, error: review }
        : { ok: true, result: review }
    }
    if (request.operation === 'app.state') return { ok: true, result: appState.value }

    return { ok: true, result: null }
  })

  await show(h(AddMiniscriptScreen, { parentWalletId: 'first' }))
  await settle()

  return backend
}

async function findBackups(problem: string | null = null) {
  const backend = await showScreen(reviewOf(problem))

  await click(buttonLabelled('Restore from chain'))
  await click(buttonNamed('Find backups on chain'))
  await settle()

  return backend
}

// Pastes the text with this name typed beside it, then presses the form's one button.
async function paste(review: ImportReview | string, name = 'Vault') {
  const backend = await showScreen(review)

  await click(buttonLabelled('Import a wallet'))
  await fill('Descriptor or backup file', pasted)
  await fill('Wallet name', name)
  await click(buttonNamed('Review'))
  await settle()

  return backend
}

function fieldNamed(label: string): HTMLInputElement | HTMLTextAreaElement {
  const id = [...screen().querySelectorAll('label')]
    .find((element) => element.textContent === label)
    ?.getAttribute('for')
  const field = screen().querySelector(`[id="${id}"]`)

  if (!field) throw new Error(`No field named ${label}`)

  return field as HTMLInputElement | HTMLTextAreaElement
}

async function fill(label: string, value: string): Promise<void> {
  const field = fieldNamed(label)

  field.value = value
  field.dispatchEvent(inputEvent())
  await settle()
}

function heading(): string | null | undefined {
  return screen().querySelector('h1')?.textContent
}

function operations(requests: { operation: string }[]): string[] {
  return requests.map(({ operation }) => operation)
}

function addedWith(requests: { operation: string; payload: unknown }[]): unknown {
  return requests.find(({ operation }) => operation === 'miniscript.add')?.payload
}

// Whoever wrote a descriptor or backup chose its keys and paths, which a backup's text doesn't
// show the user at all, so pasted text is shown before it is added.
describe('pasted text', () => {
  afterEach(async () => {
    await show(null)
  })

  it('is reviewed before anything is added, and added only from the review', async () => {
    const { requests } = await paste(reviewOf(null))

    expect(operations(requests)).not.toContain('miniscript.add')
    expect(requests.at(-1)).toMatchObject({
      operation: 'miniscript.review',
      payload: { parentWalletId: 'first', text: pasted },
    })
    expect(heading()).toBe('Add Vault')
    expect(
      [...screen().querySelectorAll('[data-testid="review-key"]')].map((row) => row.textContent),
    ).toEqual([`First · first${ownKey}`, `Bob${otherKey}`])

    await click(buttonNamed('Add wallet'))
    await settle()

    expect(addedWith(requests)).toEqual({ name: 'Vault', parentWalletId: 'first', text: pasted })
  })

  it('warns that whoever wrote it chose its keys, and names a key that can spend alone', async () => {
    await paste(reviewOf(null, bobAlone(0)))

    expect(screen().textContent).toContain(
      'Whoever wrote this descriptor or backup chose its keys and paths.',
    )
    expect(screen().textContent).toContain('only if both addresses below match')
    expect(screen().querySelector('[data-testid="review-solo-keys"]')?.textContent).toBe(
      "This Saffron doesn't hold the key named Bob, which can spend alone now.",
    )
  })

  it('says a key that can spend alone with a secret, which whoever made the wallet may know', async () => {
    await paste(reviewOf(null, bobAlone(1)))

    expect(screen().querySelector('[data-testid="review-solo-keys"]')?.textContent).toBe(
      "This Saffron doesn't hold the key named Bob, which can spend alone with a secret that whoever made the wallet may know.",
    )
  })

  it('goes back to the form with the text and name kept, adding nothing', async () => {
    const { requests } = await paste(reviewOf(null))

    await click(buttonNamed('Back'))
    await settle()

    expect(fieldNamed('Descriptor or backup file').value).toBe(pasted)
    expect(fieldNamed('Wallet name').value).toBe('Vault')
    expect(operations(requests)).not.toContain('miniscript.add')

    await click(buttonNamed('Review'))
    await settle()
    await click(buttonNamed('Add wallet'))
    await settle()

    expect(addedWith(requests)).toEqual({ name: 'Vault', parentWalletId: 'first', text: pasted })
  })

  it("says why a wallet can't be added, with Add wallet off", async () => {
    const { requests } = await paste(reviewOf('This wallet has the same addresses as Vault'))

    expect(screen().textContent).toContain('This wallet has the same addresses as Vault')
    expect(buttonNamed('Add wallet')?.hasAttribute('disabled')).toBe(true)
    expect(operations(requests)).not.toContain('miniscript.add')
  })

  it('shows on the form why the text was refused', async () => {
    const refusal = 'This backup is for testnet.'
    const { requests } = await paste(refusal)

    expect(screen().textContent).toContain(refusal)
    expect(fieldNamed('Descriptor or backup file').value).toBe(pasted)
    expect(operations(requests)).not.toContain('miniscript.add')
  })

  // Saffron adds the wallet under the name typed, trimmed, or else under the review's.
  it('is titled with the name typed, as it is added', async () => {
    const { requests } = await paste(reviewOf(null), '  Vault  ')

    expect(heading()).toBe('Add Vault')

    await click(buttonNamed('Add wallet'))
    await settle()

    expect(addedWith(requests)).toEqual({ name: 'Vault', parentWalletId: 'first', text: pasted })
  })

  it('is titled with the name the review gives when none is typed', async () => {
    const { requests } = await paste(reviewOf(null), '  ')

    expect(heading()).toBe('Add Family vault')

    await click(buttonNamed('Add wallet'))
    await settle()

    expect(addedWith(requests)).toEqual({ name: '', parentWalletId: 'first', text: pasted })
  })
})

// Anyone who knows one of a wallet's keys can file a backup the seed opens, with keys of their own
// beside it, so a backup found on chain is shown before it is added.
describe('a backup found on chain', () => {
  afterEach(async () => {
    await show(null)
  })

  it('shows what the wallet is before it restores it, and restores only from there', async () => {
    const { requests } = await findBackups()

    await click(buttonNamed('Restore Family vault'))
    await settle()

    expect(operations(requests)).not.toContain('miniscript.add')
    expect(requests.at(-1)).toMatchObject({
      operation: 'miniscript.review',
      payload: { parentWalletId: 'first', text: backup.text },
    })
    expect(heading()).toBe('Restore Family vault')
    // Anyone can match a checksum, so the review holds the wallet to its addresses alone.
    expect(screen().textContent).not.toContain('Checksum')
    expect(screen().textContent).toContain('only if both addresses below match')
    expect(
      [...screen().querySelectorAll('[data-testid="review-key"]')].map((row) => row.textContent),
    ).toEqual([`First · first${ownKey}`, `Bob${otherKey}`])
    // Whoever wrote the backup named its keys, so the key Saffron holds is marked where a path
    // names it.
    expect(screen().querySelector('[data-testid="approval-paths"]')?.textContent).toBe(
      'First (yours) and Bob',
    )

    await click(buttonNamed('Restore wallet'))
    await settle()

    expect(addedWith(requests)).toEqual({ name: '', parentWalletId: 'first', text: backup.text })
  })

  it('goes back to the backups it found without restoring one', async () => {
    const { requests } = await findBackups()

    await click(buttonNamed('Restore Family vault'))
    await settle()
    await click(buttonNamed('Back'))
    await settle()

    expect(buttonNamed('Restore Family vault')).toBeDefined()
    expect(operations(requests)).not.toContain('miniscript.add')
  })

  it("says why a wallet can't be restored, with Restore off", async () => {
    const { requests } = await findBackups('This wallet has the same addresses as Vault')

    await click(buttonNamed('Restore Family vault'))
    await settle()

    expect(screen().textContent).toContain('This wallet has the same addresses as Vault')
    expect(buttonNamed('Restore wallet')?.hasAttribute('disabled')).toBe(true)
    expect(operations(requests)).not.toContain('miniscript.add')
  })
})

describe('the portal and local wallet actions', () => {
  afterEach(async () => {
    await show(null)
  })

  const portalActions = ['Create wallet', 'Join with invite']
  const localActions = ['Restore from chain', 'Import a wallet', 'Share a public key']

  function phrasePicker(): HTMLSelectElement | null {
    return screen().querySelector<HTMLSelectElement>('select[aria-label="Recovery phrase"]')
  }

  async function choosePhrase(name: string) {
    const select = phrasePicker()
    if (!select) throw new Error('No recovery phrase picker')

    const index = [...select.options].findIndex((option) => option.textContent === name)
    if (index < 0) throw new Error(`No recovery phrase named ${name}`)

    select.selectedIndex = index
    select.dispatchEvent(new window.Event('change', { bubbles: true }))
    await settle()
  }

  async function showTwoSeeds(
    backend: Parameters<typeof serve>[0],
    parentWalletId = 'hot',
    allowSeedSwitch = true,
  ) {
    fakeBrowser.reset()
    const state = walletState()

    appState.value = {
      ...state,
      wallets: ['Hot', 'Cold'].map((name) => ({
        id: name.toLowerCase(),
        name,
        kind: 'mnemonic',
        layout: 'lanes',
        parentWalletId: null,
        backupStep: null,
      })),
      activeWalletId: 'hot',
    }
    const answering = serve(backend)

    await show(h(AddMiniscriptScreen, { parentWalletId, allowSeedSwitch }))
    await settle()

    return answering
  }

  it('groups all five actions and waits for one before loading its fields or data', async () => {
    const { requests } = await showScreen(reviewOf(null))

    const groupFor = (name: string) => buttonLabelled(name)?.closest('section')
    const portal = groupFor('Create wallet')
    const local = groupFor('Restore from chain')

    expect(portal?.textContent).toContain('Signing portal')
    expect(local?.textContent).toContain('In Saffron')
    expect(local).not.toBe(portal)
    for (const name of portalActions) expect(groupFor(name)).toBe(portal)
    for (const name of localActions) expect(groupFor(name)).toBe(local)

    expect(screen().querySelector('input, textarea, [data-testid="miniscript-key"]')).toBeNull()
    expect(requests).toEqual([])

    await click(buttonLabelled('Create wallet'))
    await settle()

    expect(requests).toMatchObject([{ operation: 'portal.openNew', payload: null }])
  })

  it('opens the link in the invite and leaves the local phrase out of the request', async () => {
    const { requests } = await showTwoSeeds(() => ({ ok: true, result: null }))

    await choosePhrase('Cold')
    await click(buttonLabelled('Join with invite'))

    const submit = buttonNamed('Open invite')
    const form = screen().querySelector('form')

    expect(submit?.hasAttribute('disabled')).toBe(true)
    expect(phrasePicker()).toBeNull()
    if (!form) throw new Error('The invite form is missing')

    const link = 'https://portal.example/#example-link'
    await fill('Join with portal invite link', link)

    expect(buttonNamed('Open invite')?.hasAttribute('disabled')).toBe(false)
    form.dispatchEvent(submitEvent())
    await settle()

    expect(requests).toMatchObject([{ operation: 'portal.openInvite', payload: { link } }])
  })

  it('keeps the local phrase selector apart from the portal actions', async () => {
    await showTwoSeeds(() => ({ ok: true, result: null }))

    const local = buttonLabelled('Share a public key')?.closest('section')
    const select = phrasePicker()

    expect([...(select?.options ?? [])].map((option) => option.textContent)).toEqual([
      'Hot',
      'Cold',
    ])
    expect(select?.closest('section')).toBe(local)
    const portal = buttonLabelled('Create wallet')?.closest('section')

    expect(portal?.textContent).not.toContain('Cold')
    expect(portal?.textContent).not.toMatch(/recovery phrase/i)
  })

  it('stays scoped to the named phrase when opened under a seed', async () => {
    const { requests } = await showTwoSeeds(
      () => ({ ok: true, result: { key: ownKey } }),
      'cold',
      false,
    )

    expect(screen().querySelector('[data-testid="seed-scope"]')?.textContent).toContain('Cold')
    expect(phrasePicker()).toBeNull()
    await click(buttonLabelled('Share a public key'))
    await settle()

    expect(screen().textContent).toContain('Cold')
    expect(screen().querySelector('[data-testid="miniscript-key"]')?.textContent).toBe(ownKey)
    expect(buttonNamed('Copy key')).toBeDefined()
    expect(requests).toMatchObject([
      { operation: 'miniscript.key', payload: { parentWalletId: 'cold' } },
    ])
  })

  it('refuses local actions when the phrase it opened under is gone', async () => {
    const { requests } = await showTwoSeeds(() => ({ ok: true, result: null }), 'removed', false)

    expect(screen().textContent).toContain('No such recovery phrase')
    for (const name of localActions) {
      const row = buttonLabelled(name)
      expect(!row || row.disabled).toBe(true)
    }
    expect(requests).toEqual([])
  })

  it('returns to the actions to pick another phrase after the current task loses its own', async () => {
    const { requests } = await showTwoSeeds(() => ({ ok: true, result: { key: ownKey } }))
    const state = appState.value
    if (!state) throw new Error('Missing wallet state')

    // Hot can be removed elsewhere while the active wallet, Cold, stays the same.
    const activeCold = { ...state, activeWalletId: 'cold' }
    appState.value = activeCold
    await click(buttonLabelled('Share a public key'))
    await settle()
    expect(screen().textContent).toContain(ownKey)

    appState.value = { ...activeCold, wallets: activeCold.wallets.filter(({ id }) => id !== 'hot') }
    await settle()

    expect(heading()).toBe('Share a public key')
    expect(screen().textContent).toContain('No such recovery phrase')
    expect(screen().textContent).not.toContain(ownKey)
    expect(buttonNamed('Copy key')).toBeUndefined()
    expect(phrasePicker()).toBeNull()

    await click(buttonLabelled('Back'))
    expect(heading()).toBe('Vault & multisig')
    for (const name of localActions) expect(buttonLabelled(name)).toBeUndefined()
    await choosePhrase('Cold')

    expect(heading()).toBe('Vault & multisig')
    for (const name of localActions) expect(buttonLabelled(name)).toBeDefined()
    expect(screen().textContent).not.toContain('No such recovery phrase')
    expect(requests).toMatchObject([
      { operation: 'miniscript.key', payload: { parentWalletId: 'hot' } },
    ])
  })

  it('leaves a key error on its page and reads the newly selected phrase when reopened', async () => {
    const { requests } = await showTwoSeeds((request) => {
      if (request.operation !== 'miniscript.key') return { ok: true, result: null }
      return (request.payload as { parentWalletId: string }).parentWalletId === 'hot'
        ? { ok: false, error: "Hot's key can't be read" }
        : { ok: true, result: { key: ownKey } }
    })

    await click(buttonLabelled('Share a public key'))
    await settle()
    expect(screen().textContent).toContain("Hot's key can't be read")
    await click(buttonLabelled('Back'))
    expect(screen().textContent).not.toContain("Hot's key can't be read")

    await choosePhrase('Cold')
    await click(buttonLabelled('Share a public key'))
    await settle()

    expect(screen().textContent).toContain('Cold')
    expect(screen().textContent).toContain(ownKey)
    expect(screen().textContent).not.toContain("Hot's key can't be read")
    expect(requests.map(({ payload }) => payload)).toEqual([
      { parentWalletId: 'hot' },
      { parentWalletId: 'cold' },
    ])
  })

  it('never offers a late public key under the next phrase', async () => {
    const { held } = await showTwoSeeds(() => 'hold')

    await click(buttonLabelled('Share a public key'))
    await settle()
    await click(buttonLabelled('Back'))
    await choosePhrase('Cold')
    await click(buttonLabelled('Share a public key'))
    await settle()

    expect(held.map(({ request }) => request.payload)).toEqual([
      { parentWalletId: 'hot' },
      { parentWalletId: 'cold' },
    ])
    held[0]?.respond({ ok: true, result: { key: otherKey } })
    await settle()

    expect(screen().textContent).toContain('Cold')
    expect(screen().textContent).not.toContain(otherKey)
    expect(screen().querySelector('[data-testid="miniscript-key"]')).toBeNull()

    held[1]?.respond({ ok: true, result: { key: ownKey } })
    await settle()
    expect(screen().querySelector('[data-testid="miniscript-key"]')?.textContent).toBe(ownKey)
  })

  it('drops a backup search when its page is left, even after the same page is reopened', async () => {
    const { held } = await showTwoSeeds(() => 'hold')

    await click(buttonLabelled('Restore from chain'))
    await click(buttonNamed('Find backups on chain'))
    await settle()
    await click(buttonLabelled('Back'))
    await choosePhrase('Cold')
    await choosePhrase('Hot')
    await click(buttonLabelled('Restore from chain'))

    expect(held.map(({ request }) => request.payload)).toEqual([{ parentWalletId: 'hot' }])
    held[0]?.respond({ ok: true, result: { backups: [backup], portal: 'https://portal.example' } })
    await settle()

    expect(buttonNamed('Restore Family vault')).toBeUndefined()
    expect(buttonNamed('Find backups on chain')?.hasAttribute('disabled')).toBe(false)
  })

  it('ignores a late review after leaving the import and reopening it for the same phrase', async () => {
    const { held } = await showTwoSeeds(() => 'hold')

    await click(buttonLabelled('Import a wallet'))
    expect(buttonNamed('Review')?.hasAttribute('disabled')).toBe(true)
    await fill('Descriptor or backup file', pasted)
    await click(buttonNamed('Review'))
    await settle()
    await click(buttonLabelled('Back'))
    await click(buttonLabelled('Import a wallet'))
    await fill('Descriptor or backup file', 'another descriptor')

    expect(held.map(({ request }) => request.operation)).toEqual(['miniscript.review'])
    held[0]?.respond({ ok: true, result: reviewOf(null) })
    await settle()

    expect(fieldNamed('Descriptor or backup file').value).toBe('another descriptor')
    expect(buttonNamed('Review')?.hasAttribute('disabled')).toBe(false)
    expect(buttonNamed('Add wallet')).toBeUndefined()
  })
})
