import { h } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { OperationRequest } from '../src/messaging/operations'
import { shortOutpoint } from '../src/shared/outpoint'
import { droppedPicksMessage } from '../src/ui/pages/popup/send/coin-picker'
import { SendScreen } from '../src/ui/pages/popup/send/send-screen'
import { appState, resetSyncTracking } from '../src/ui/stores/app'
import { clearSendDrafts } from '../src/ui/stores/send-draft'
import {
  buttonLabelled,
  buttonNamed,
  click,
  feeOptions,
  fieldLabelled,
  menuItemNamed,
  nameRecipient,
  screen,
  serve,
  settle,
  show,
  snapshotInscription,
  snapshotUtxo,
  stubDialog,
  submitEvent,
  typeInto,
  walletState,
} from './popup-render'

const payment = snapshotUtxo({ outpoint: `${'a'.repeat(64)}:0`, value: '50000' })
const ordinals = snapshotUtxo({
  outpoint: `${'b'.repeat(64)}:0`,
  value: '10000',
  address: 'bcrt1pordinals',
  role: 'ordinals',
  inscriptionCount: 2,
  protectionReasons: ['ordinals-address'],
})
const pending = snapshotUtxo({
  outpoint: `${'c'.repeat(64)}:0`,
  confirmations: 0,
  pending: true,
})

let requests: OperationRequest[]

afterEach(async () => {
  clearSendDrafts()
  await show(null)
})

beforeEach(async () => {
  fakeBrowser.reset()
  resetSyncTracking()
  appState.value = walletState({
    utxos: [payment, ordinals, pending],
    inscriptions: [
      snapshotInscription({ id: 'firsti0', number: 7, outpoint: ordinals.outpoint }),
      snapshotInscription({ id: 'secondi0', number: 8, outpoint: ordinals.outpoint }),
    ],
  })
  requests = serve((request) => {
    if (request.operation === 'fees.estimate') return { ok: true, result: feeOptions }
    if (request.operation === 'wallet.sync') return 'hold'

    return { ok: false, error: 'Not reviewed in this test.' }
  }).requests
  await show(h(SendScreen, {}))
  await settle()
  await nameRecipient()
  await typeInto(fieldLabelled('Amount'), '0.0001')
  await click(buttonNamed('CoinsAutomatic'))
  stubDialog()
})

function checkbox(outpoint: string): HTMLInputElement {
  const found = screen().querySelector<HTMLInputElement>(`[aria-label="Pick coin ${outpoint}"]`)

  if (!found) throw new Error(`No checkbox for ${outpoint}`)

  return found
}

async function toggle(outpoint: string): Promise<void> {
  const box = checkbox(outpoint)

  box.checked = !box.checked
  await act(() => {
    box.dispatchEvent(new window.Event('change', { bubbles: true }))
  })
}

// What pressing Review asks the service worker for.
async function reviewPayload(): Promise<unknown> {
  await click(screen().querySelector('footer > button') ?? undefined)
  await settle()
  await act(() => {
    screen().querySelector('form')?.dispatchEvent(submitEvent())
  })
  await settle()

  return requests.find((request) => request.operation === 'send.prepareBitcoin')?.payload
}

// linkedom runs a button's listener again when its click bubbles to the dialog's own listener,
// so this click doesn't bubble.
async function pressInSheet(name: string): Promise<void> {
  const button = [...(screen().querySelector('dialog')?.querySelectorAll('button') ?? [])].find(
    (candidate) => candidate.textContent === name,
  )

  if (!button) throw new Error(`No ${name} button in the sheet`)

  await act(() => {
    button.dispatchEvent(new window.Event('click'))
  })
}

// A group's tab reads as its name and count, and says so once it holds a pick.
function groupTab(name: string): Element | undefined {
  return [...screen().querySelectorAll('[aria-label="Coins to show"] [role="tab"]')].find((tab) =>
    tab.textContent?.startsWith(name),
  )
}

function listedOutpoints(): (string | undefined)[] {
  return [...screen().querySelectorAll('[aria-label="Coins to spend"] input')].map((box) =>
    box.getAttribute('aria-label')?.replace('Pick coin ', ''),
  )
}

// A box drawn ticked: linkedom keeps that as the attribute, and a tick made in place as the property.
function drawnTicked(outpoint: string): boolean {
  return checkbox(outpoint).hasAttribute('checked')
}

function sheet(): HTMLDialogElement {
  const dialog = screen().querySelector('dialog')

  if (!dialog) throw new Error('The screen has no sheet')

  return dialog
}

describe("Send's coin list", () => {
  it('opens with every coin ready to pick directly, and shows the send target in the footer', () => {
    expect(listedOutpoints()).toEqual([payment.outpoint, pending.outpoint])
    expect(checkbox(payment.outpoint).disabled).toBe(false)
    expect(checkbox(pending.outpoint).disabled).toBe(false)
    expect(screen().textContent).toContain('Sending 0.0001 BTC')
    expect(screen().querySelector<HTMLButtonElement>('footer button')?.disabled).toBe(true)
    expect(screen().querySelector<HTMLButtonElement>('footer button')?.textContent).toBe(
      'Choose coins to use',
    )
  })

  it('lists the protected coins in a separate tab, each with its count', async () => {
    expect(groupTab('Available')?.textContent).toBe('Available 2')
    expect(groupTab('Protected')?.textContent).toBe('Protected 1')
    expect(groupTab('Available')?.getAttribute('aria-selected')).toBe('true')

    await click(groupTab('Protected'))

    expect(listedOutpoints()).toEqual([ordinals.outpoint])
    expect(groupTab('Protected')?.getAttribute('aria-selected')).toBe('true')
    expect(screen().textContent).toContain('Kept out of automatic sends')
  })

  it('lists every coin together, with their count, in a wallet with nothing protected', async () => {
    await act(() => {
      appState.value = walletState({ utxos: [payment, pending] })
    })

    expect(screen().querySelector('[aria-label="Coins to show"]')).toBeNull()
    expect(screen().textContent).toContain('2 coins')
    expect(listedOutpoints()).toEqual([payment.outpoint, pending.outpoint])
  })

  it('says so when every coin is protected, with the protected ones a press away', async () => {
    await act(() => {
      appState.value = walletState({ utxos: [ordinals] })
    })

    expect(screen().querySelector('[aria-label="Coins to spend"]')).toBeNull()
    expect(screen().textContent).toContain('No available coins yet.')

    await click(groupTab('Protected'))

    expect(listedOutpoints()).toEqual([ordinals.outpoint])
  })

  it('lists the largest coin first, and in the order its menu sets', async () => {
    const small = snapshotUtxo({ outpoint: `${'d'.repeat(64)}:0`, value: '600', confirmations: 9 })
    const large = snapshotUtxo({
      outpoint: `${'e'.repeat(64)}:0`,
      value: '90000',
      confirmations: 3,
    })

    await act(() => {
      appState.value = walletState({ utxos: [small, payment, large] })
    })

    expect(listedOutpoints()).toEqual([large.outpoint, payment.outpoint, small.outpoint])

    await click(menuItemNamed('Sort coins', 'Oldest'))

    expect(listedOutpoints()).toEqual([small.outpoint, large.outpoint, payment.outpoint])
  })

  it('marks a tab with a tick while one of its coins is picked, so a pick out of view shows', async () => {
    const ticked = (name: string) => groupTab(name)?.querySelector('[data-testid="group-picked"]')

    expect(ticked('Available')).toBeNull()

    await toggle(payment.outpoint)
    await click(groupTab('Protected'))

    expect(ticked('Available')).not.toBeNull()
    expect(ticked('Protected')).toBeNull()
    expect(groupTab('Available')?.textContent).toBe('Available 2 with picks')

    await click(groupTab('Available'))
    await toggle(payment.outpoint)

    expect(ticked('Available')).toBeNull()
  })

  it('keeps receive and ordinals rows quiet, while still naming change coins', async () => {
    const change = snapshotUtxo({
      outpoint: `${'d'.repeat(64)}:0`,
      value: '30000',
      role: 'change',
    })

    await act(() => {
      appState.value = walletState({ utxos: [payment, change, ordinals] })
    })

    const rowText = (outpoint: string) => checkbox(outpoint).closest('li')?.textContent ?? ''

    expect(rowText(payment.outpoint)).not.toContain('Payment')
    expect(rowText(change.outpoint)).toContain('Change')

    await click(groupTab('Protected'))

    expect(rowText(ordinals.outpoint)).not.toContain('Protected')
    expect(rowText(ordinals.outpoint)).not.toContain('Ordinals')
  })

  it('names each coin by its short outpoint, beside its amount where a long title leaves it whole', () => {
    const row = checkbox(payment.outpoint).closest('li')
    const named = row?.querySelector('[data-testid="coin-outpoint"]')

    expect(named?.textContent).toBe(shortOutpoint(payment.outpoint))
    expect(named?.previousElementSibling?.getAttribute('data-testid')).toBe('coin-amount')
  })

  it('says so when there are no coins to choose, instead of an empty list', async () => {
    await act(() => {
      appState.value = walletState({ utxos: [] })
    })

    expect(screen().querySelector('[aria-label="Coins to spend"]')).toBeNull()
    expect(screen().textContent).toContain('No coins to choose yet.')
  })

  it('picks a plain coin at once, counts it against the target, and clears with Clear', async () => {
    await toggle(payment.outpoint)

    expect(checkbox(payment.outpoint).checked).toBe(true)
    expect(screen().textContent).toContain('Picked: 0.0005 / 0.0001 BTC')
    expect(sheet().open).toBe(false)

    await click(buttonNamed('Clear'))

    expect(checkbox(payment.outpoint).checked).toBe(false)
    expect(screen().textContent).toContain('Sending 0.0001 BTC')
  })

  it('says when picked coins fall short of the amount or leave nothing for the fee', async () => {
    const small = snapshotUtxo({ outpoint: `${'d'.repeat(64)}:0`, value: '6000' })
    const exact = snapshotUtxo({ outpoint: `${'e'.repeat(64)}:0`, value: '4000' })

    await act(() => {
      appState.value = walletState({ utxos: [small, exact, payment] })
    })

    await toggle(small.outpoint)

    expect(screen().textContent).toContain('Picked: 0.00006 / 0.0001 BTC')
    expect(screen().textContent).toContain('Short by 0.00004 BTC plus fee.')

    await toggle(exact.outpoint)

    expect(screen().textContent).toContain('Picked: 0.0001 / 0.0001 BTC')
    expect(screen().textContent).toContain('Pick more to cover the network fee.')

    await toggle(payment.outpoint)

    expect(screen().textContent).toContain('Picked: 0.0006 / 0.0001 BTC')
    expect(screen().textContent).not.toContain('Short by')
    expect(screen().textContent).not.toContain('Pick more to cover the network fee.')
  })

  it('notes Max in the footer when Send has Max selected', async () => {
    await click(buttonLabelled('Back'))
    await click(buttonNamed('Max'))
    await click(buttonNamed('CoinsAutomatic'))

    expect(screen().textContent).toContain('Sending Max')

    await toggle(payment.outpoint)

    expect(screen().textContent).toContain('Picked: 0.0005 BTC (Max)')
  })

  it('asks before picking a protected coin, listing its inscriptions', async () => {
    await click(groupTab('Protected'))
    await toggle(ordinals.outpoint)

    expect(checkbox(ordinals.outpoint).checked).toBe(false)
    expect(sheet().open).toBe(true)
    expect(sheet().textContent).toContain("It's on your protected address")
    expect(sheet().textContent).toContain('#7')
    expect(sheet().textContent).toContain('#8')

    await pressInSheet('Cancel')

    expect(checkbox(ordinals.outpoint).checked).toBe(false)

    await toggle(ordinals.outpoint)
    await pressInSheet('Spend this coin')

    expect(checkbox(ordinals.outpoint).checked).toBe(true)
  })

  it('asks before picking a pending coin, which may hold what nobody knows of yet', async () => {
    await toggle(pending.outpoint)

    expect(checkbox(pending.outpoint).checked).toBe(false)
    expect(sheet().open).toBe(true)
    expect(sheet().getAttribute('aria-label')).toBe('Spend a pending coin?')
    expect(sheet().textContent).toContain("It isn't confirmed yet, so ord can't say what it holds.")
    expect(sheet().textContent).toContain(
      'If it holds inscriptions, spending it can send them to the recipient or to the fee.',
    )
    expect(sheet().textContent).not.toContain('ord reports no inscriptions on it.')

    await pressInSheet('Cancel')

    expect(checkbox(pending.outpoint).checked).toBe(false)

    await toggle(pending.outpoint)
    await pressInSheet('Spend this coin')

    expect(checkbox(pending.outpoint).checked).toBe(true)
    expect(screen().textContent).toContain('Picked: 0.0001 / 0.0001 BTC')
  })

  it('says ord has yet to index a confirmed coin it has not reached', async () => {
    const unindexed = snapshotUtxo({ outpoint: `${'f'.repeat(64)}:0`, pending: true })

    await act(() => {
      appState.value = walletState({ utxos: [unindexed] })
    })
    await toggle(unindexed.outpoint)

    expect(sheet().textContent).toContain(
      "ord hasn't indexed it yet, so Saffron can't tell what it holds.",
    )
  })

  it('says both why a protected coin is kept and that it is pending', async () => {
    const arriving = {
      ...ordinals,
      confirmations: 0,
      pending: true,
      inscriptionCount: 0,
    }

    await act(() => {
      appState.value = walletState({ utxos: [arriving] })
    })
    await click(groupTab('Protected'))
    await toggle(arriving.outpoint)

    expect(sheet().getAttribute('aria-label')).toBe('Spend a protected coin?')
    expect(sheet().textContent).toContain("It's on your protected address")
    expect(sheet().textContent).toContain("It isn't confirmed yet")

    await pressInSheet('Spend this coin')

    expect(await reviewPayload()).toMatchObject({
      coins: { confirmed: [arriving.outpoint], confirmedPending: [arriving.outpoint] },
    })
  })

  it('sends the picks and their confirmations with the review', async () => {
    await toggle(payment.outpoint)
    await toggle(pending.outpoint)
    await pressInSheet('Spend this coin')
    await click(groupTab('Protected'))
    await toggle(ordinals.outpoint)
    await pressInSheet('Spend this coin')

    expect(await reviewPayload()).toMatchObject({
      coins: {
        outpoints: [payment.outpoint, pending.outpoint, ordinals.outpoint],
        confirmed: [ordinals.outpoint],
        confirmedPending: [pending.outpoint],
      },
    })
  })

  it('forgets a confirmation with its pick', async () => {
    await toggle(payment.outpoint)
    await toggle(pending.outpoint)
    await pressInSheet('Spend this coin')
    await toggle(pending.outpoint)

    expect(await reviewPayload()).toMatchObject({
      coins: { outpoints: [payment.outpoint], confirmed: [], confirmedPending: [] },
    })
  })

  it('asks about the coin as a sync since has it, and confirms it as that', async () => {
    await toggle(pending.outpoint)

    expect(sheet().getAttribute('aria-label')).toBe('Spend a pending coin?')

    const indexed = snapshotUtxo({
      outpoint: pending.outpoint,
      inscriptionCount: 1,
      protectionReasons: ['inscription'],
    })

    await act(() => {
      appState.value = walletState({ utxos: [payment, indexed] })
    })

    expect(sheet().getAttribute('aria-label')).toBe('Spend a protected coin?')
    expect(sheet().textContent).toContain('ord reports 1 inscription on it')

    await pressInSheet('Spend this coin')

    expect(await reviewPayload()).toMatchObject({
      coins: { outpoints: [indexed.outpoint], confirmed: [indexed.outpoint], confirmedPending: [] },
    })
  })

  it('closes the sheet on a coin that needs none any more, and leaves it unpicked', async () => {
    await toggle(pending.outpoint)

    expect(sheet().open).toBe(true)

    const settled = snapshotUtxo({ outpoint: pending.outpoint })

    await act(() => {
      appState.value = walletState({ utxos: [payment, settled] })
    })

    expect(sheet().open).toBe(false)
    expect(drawnTicked(pending.outpoint)).toBe(false)

    await act(() => {
      appState.value = walletState({ utxos: [payment, pending] })
    })

    expect(sheet().open).toBe(false)
  })

  it('says so when a picked coin leaves the wallet', async () => {
    await toggle(payment.outpoint)
    await click(groupTab('Protected'))
    await toggle(ordinals.outpoint)
    await pressInSheet('Spend this coin')

    expect(screen().textContent).not.toContain(droppedPicksMessage(1))

    await act(() => {
      appState.value = walletState({ utxos: [payment, pending] })
    })

    expect(screen().textContent).toContain(droppedPicksMessage(1))
    expect(screen().textContent).toContain('Picked: 0.0005')

    await toggle(payment.outpoint)

    expect(screen().textContent).not.toContain(droppedPicksMessage(1))
  })

  it('names each coin by its short outpoint, as refusals do', () => {
    expect(screen().querySelector('[aria-label="Coins to spend"]')?.textContent).toContain(
      'aaaaaaaa…:0',
    )
  })

  // A row's notes share one line that clips what doesn't fit, and the coin's sheet shows the address
  // in full.
  it('keeps what a labelled coin carries in view, its address last and cut short first', async () => {
    const inscribed = snapshotUtxo({
      outpoint: `${'d'.repeat(64)}:1`,
      value: '546',
      address: 'bcrt1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq',
      role: 'change',
      inscriptionCount: 1,
      plain: false,
    })

    await act(() => {
      appState.value = {
        ...walletState({
          utxos: [inscribed],
          inscriptions: [
            snapshotInscription({ id: 'heldi0', number: 9, outpoint: inscribed.outpoint }),
          ],
        }),
        coinLabels: { [inscribed.outpoint]: 'Savings from March' },
      }
    })
    await settle()

    const line = checkbox(inscribed.outpoint).closest('li')?.querySelector('.whitespace-nowrap')
    const notes = [...(line?.children ?? [])]
    const classes = notes.map((note) => note.getAttribute('class')?.split(' ') ?? [])

    expect(notes.map((note) => note.textContent)).toEqual(['Change', '#9', 'bcrt1qar…wf5mdq'])
    expect(classes[0]).toContain('shrink-0')
    expect(classes[1]).toContain('shrink-0')
    expect(classes[2]).toEqual(expect.arrayContaining(['min-w-0', 'truncate', 'font-mono']))
  })

  it('discards edits with Back, and switches back to automatic after clearing applied picks', async () => {
    expect(screen().querySelector<HTMLButtonElement>('footer button')?.disabled).toBe(true)
    await toggle(payment.outpoint)
    await click(buttonLabelled('Back'))
    expect(buttonNamed('CoinsAutomatic')).toBeDefined()
    expect(fieldLabelled('Amount')?.value).toBe('0.0001')

    await click(buttonNamed('CoinsAutomatic'))
    await toggle(payment.outpoint)
    await click(buttonNamed('Use 1 coin'))
    await click(buttonNamed('Coins1 coin selected'))
    expect(drawnTicked(payment.outpoint)).toBe(true)

    await click(buttonNamed('Clear'))
    expect(buttonNamed('Use automatic selection')?.hasAttribute('disabled')).toBe(false)
    await click(buttonLabelled('Back'))
    expect(buttonNamed('Coins1 coin selected')).toBeDefined()

    await click(buttonNamed('Coins1 coin selected'))
    await click(buttonNamed('Clear'))
    await click(buttonNamed('Use automatic selection'))
    expect(buttonNamed('CoinsAutomatic')).toBeDefined()
  })

  it('flags an applied pick that disappears on Send and lets the user pick another or return to automatic', async () => {
    await toggle(payment.outpoint)
    await click(buttonNamed('Use 1 coin'))
    await act(() => {
      appState.value = walletState({ utxos: [ordinals] })
    })

    expect(screen().textContent).toContain(droppedPicksMessage(1))
    expect(screen().querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true)
    await click(buttonNamed('Coins0 coins selected'))
    expect(screen().textContent).toContain(droppedPicksMessage(1))
    expect(buttonNamed('Use automatic selection')?.hasAttribute('disabled')).toBe(false)

    await click(buttonNamed('Use automatic selection'))

    expect(buttonNamed('CoinsAutomatic')).toBeDefined()
    expect(screen().textContent).not.toContain(droppedPicksMessage(1))
  })
})
