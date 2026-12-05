import { receiveWindowFullMessage } from '@saffron/core'
import { AddressText, Badge, Button, CopyButton, Notice, QrCode, Tabs } from '@saffron/ui'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { ListedPaymentAddress, ReceiveAnswer } from '../../../shared/wallet-types'
import { Screen } from '../../components/screen'
import { SyncErrorCard } from '../../components/sync-error-card'
import { ReceivePlaceholder } from '../../components/syncing-placeholder'
import { payoutAddressLabel, usedAddressNote } from '../../format/address-holdings'
import { usePeriodicSync } from '../../hooks/periodic-sync'
import {
  activeWallet,
  errorMessage,
  perform,
  refreshAppState,
  snapshot,
  syncError,
} from '../../stores/app'
import {
  currentReceiveContext,
  isCurrentReceiveContext,
  isSameReceiveWallet,
  namesShownAddress,
  type ReceiveContext,
  startReceiveChange,
  toldPaymentAddress,
} from '../../stores/receive-addresses'
import { AddressPlace } from './address-place'
import { LedgerCheck } from './ledger-check'
import { PaymentAddressesScreen } from './payment-addresses-screen'
import { ProtectedAddressesScreen } from './protected-addresses-screen'
import { BackupPrompt } from './wallets/backup-prompt'

type Lane = 'payment' | 'ordinals'
type Change = 'adding' | 'primary' | 'removing'

// Where the keyboard's focus goes as a page of addresses closes: the address its row or New address
// chose, or what opened it.
type Handoff = { to: 'address' | 'opener' }

export function ReceiveScreen() {
  const backupStep = activeWallet.value?.backupStep ?? null
  const [addresses, setAddresses] = useState<ReceiveAnswer>()
  const [lane, setLane] = useState<Lane>('payment')
  const [readProblem, setReadProblem] = useState<string | null>(null)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [reloads, setReloads] = useState(0)
  const [busy, setBusy] = useState<Change | null>(null)
  // The protected address picked from the list, by index: the primary one until then.
  const [picked, setPicked] = useState<number | null>(null)
  // The payment address picked from the list, as it was then: the newest one, which moves on once
  // paid, until then.
  const [pickedPayment, setPickedPayment] = useState<ListedPaymentAddress | null>(null)
  const [listing, setListing] = useState(false)
  const [handoff, setHandoff] = useState<Handoff | null>(null)
  const shownAddress = useRef<HTMLParagraphElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const handledReloads = useRef(0)
  const onLedger = activeWallet.value?.kind === 'ledger'
  const singleAddress = activeWallet.value?.layout === 'single-address'
  const syncedAt = snapshot.value?.syncedAt
  const toldPayment = toldPaymentAddress()
  // The payment address of an answer that names an earlier one than the service worker says
  // Receive shows is an old one, shown and copied no longer while the next is read. A change this
  // page asked for brings its own answer, so what is on screen stays until it comes.
  const movedOn = addresses !== undefined && busy === null && !namesShownAddress(addresses)
  const failed = syncError.value !== null
  const problem = readProblem ?? refusal

  usePeriodicSync('receiving')

  // Refresh as it opens, after sync, and when another window or a cosign check moves the address.
  useLayoutEffect(() => {
    let current = true

    if (backupStep) return

    const reloading = handledReloads.current !== reloads

    handledReloads.current = reloads

    const context = currentReceiveContext()

    perform('wallet.receiveAddresses', { listsPayments: true })
      .then((next) => {
        if (!current || (context && !isCurrentReceiveContext(context))) return

        setAddresses(next)
        setReadProblem(null)
        if (!reloading) setRefusal(null)
      })
      .catch((caught) => {
        if (!current || (context && !isCurrentReceiveContext(context))) return

        setAddresses(undefined)
        setReadProblem(errorMessage(caught))
      })

    return () => {
      current = false
    }
  }, [syncedAt, backupStep, toldPayment, reloads])

  useEffect(() => {
    if (handoff?.to === 'address') shownAddress.current?.focus()
    if (handoff?.to === 'opener') opener.current?.focus()
  }, [handoff])

  // A failed sync shows its error on Receive in the page's place, so the page is closed: it
  // doesn't come back by itself once a sync succeeds.
  useEffect(() => {
    if (failed) setListing(false)
  }, [failed])

  const ordinalsLimit = toldPayment?.lastRecoverableOrdinalsIndex
  const listed =
    addresses?.ordinalsAddresses.filter(
      (entry) => ordinalsLimit === undefined || entry.index <= ordinalsLimit || entry.unavailable,
    ) ?? []
  const primary = listed.find(({ index }) => index === addresses?.ordinalsIndex)
  const shown = listed.find(({ index, unavailable }) => index === picked && !unavailable) ?? primary
  const payments = addresses?.paymentAddresses ?? []
  const fresh = addresses?.payment ? addresses.paymentIndex : null
  const pickedNow = payments.find(({ address }) => address === pickedPayment?.address)
  // One picked while unused is shown until it is paid, as the newest one is.
  const shownPayment =
    pickedNow && (pickedPayment?.used || !pickedNow.used)
      ? pickedNow
      : payments.find(({ index }) => index === fresh)

  // One change at a time: a press while another is on its way does nothing.
  async function change(kind: Change, act: (context: ReceiveContext | null) => Promise<void>) {
    if (busy) return

    const context = startReceiveChange()

    setBusy(kind)
    setReadProblem(null)
    setRefusal(null)

    try {
      await act(context)
    } catch (caught) {
      if (!context || isSameReceiveWallet(context)) {
        setRefusal(errorMessage(caught))
        setReloads((count) => count + 1)
      }
    } finally {
      setBusy(null)
    }
  }

  function openList() {
    setListing(true)
    setReadProblem(null)
    setRefusal(null)
  }

  function closeList(to: Handoff['to']) {
    setListing(false)
    setReadProblem(null)
    setRefusal(null)
    setHandoff({ to })
  }

  function showAddress(index: number) {
    setPicked(index)
    closeList('address')
  }

  // A press on the newest address's row picks none, so Receive still moves on once it is paid.
  function showPayment(entry: ListedPaymentAddress) {
    setPickedPayment(entry.index === fresh ? null : entry)
    closeList('address')
  }

  // What a change answered shows whatever sync landed while the wallet was asked, unless the page
  // has moved to another wallet or network, or Saffron locked, since.
  function applyAddresses(context: ReceiveContext | null, next: ReceiveAnswer): boolean {
    if (context && !isSameReceiveWallet(context)) return false

    setAddresses(next)

    return true
  }

  // Home lists the primary address's inscriptions, so it hears of a change to it, once the list
  // shows the answer.
  function makePrimary(index: number) {
    return change('primary', async (context) => {
      if (!applyAddresses(context, await perform('wallet.chooseOrdinalsAddress', { index }))) return

      await refreshAppState()
    })
  }

  // Receive shows the address listed before a removed one in its place. Removing the primary
  // makes that one the primary too.
  function removeAddress(index: number) {
    return change('removing', async (context) => {
      const before = listed.findLast((entry) => entry.index < index)

      if (!applyAddresses(context, await perform('wallet.removeOrdinalsAddress', { index }))) return

      if (picked === index) setPicked(before?.index ?? null)

      await refreshAppState()
    })
  }

  // A new protected address shows on Receive once added, and the primary stays the one it was.
  // It is the one the list lacked that can still be removed: one a sync listed meanwhile has
  // been paid.
  function addProtectedAddress() {
    return change('adding', async (context) => {
      const next = await perform('wallet.newOrdinalsAddress', null)

      if (!applyAddresses(context, next)) return

      const known = new Set(listed.map(({ index }) => index))
      const added = next?.ordinalsAddresses.find(
        ({ index, removable }) => removable && !known.has(index),
      )

      setPicked(added?.index ?? null)
      closeList('address')
    })
  }

  // The new address shows in place of one picked from the list.
  function addPaymentAddress() {
    return change('adding', async (context) => {
      if (!applyAddresses(context, await perform('wallet.newReceiveAddress', null))) return

      setPickedPayment(null)
    })
  }

  const payment = movedOn ? undefined : (shownPayment?.address ?? addresses?.payment)
  const address = lane === 'payment' ? payment : shown?.address
  const addressIndex =
    lane === 'payment' ? (shownPayment?.index ?? addresses?.paymentIndex) : shown?.index
  const walletId = activeWallet.value?.id
  const gapReached = addresses?.payment === null
  const limit = toldPayment?.lastRecoverableIndex
  const historicalOnly =
    lane === 'payment' &&
    (shownPayment?.unavailable ||
      (limit !== undefined && addressIndex !== undefined && addressIndex > limit))
  const payoutLabel = shownPayment && payoutAddressLabel(shownPayment)
  const offersNew = !singleAddress && lane === 'payment' && !gapReached
  const lists = lane === 'ordinals' && addresses?.ordinalsChain === true
  const listsPayments = lane === 'payment' && !singleAddress

  if (backupStep && walletId) {
    return (
      <Screen title="Receive" walletHeader="full" showCopyAddress={false}>
        <BackupPrompt walletId={walletId} step={backupStep} />
      </Screen>
    )
  }

  if (listing && lists && !failed && shown && primary) {
    return (
      <ProtectedAddressesScreen
        addresses={listed}
        shown={shown.index}
        primary={primary.index}
        utxos={snapshot.value?.utxos}
        adding={busy === 'adding'}
        waiting={busy !== null}
        problem={problem}
        onShow={showAddress}
        onMakePrimary={makePrimary}
        onRemove={removeAddress}
        onAdd={addProtectedAddress}
        onBack={() => closeList('opener')}
      />
    )
  }

  if (listing && listsPayments && !failed && !movedOn && payments.length > 0) {
    return (
      <PaymentAddressesScreen
        addresses={payments}
        shown={shownPayment?.index ?? null}
        fresh={fresh}
        limit={limit}
        utxos={snapshot.value?.utxos}
        onShow={showPayment}
        onBack={() => closeList('opener')}
      />
    )
  }

  const contents = (
    <>
      <p class="text-center text-sm text-content-muted">
        {laneDescription(singleAddress ? null : lane, activeWallet.value?.kind === 'miniscript')}
      </p>

      <SyncErrorCard />
      {!failed && addresses === null && <ReceivePlaceholder />}

      {!failed && lane === 'payment' && gapReached && !shownPayment && (
        <>
          <Notice tone="info">
            {payments.some((entry) => !entry.unavailable)
              ? receiveWindowFullMessage
              : 'There is no available Bitcoin address in the recovery window. Sync after a payment confirms.'}
          </Notice>
          {payments.length > 0 && (
            <Button variant="secondary" onClick={openList} ref={opener}>
              Bitcoin addresses
            </Button>
          )}
        </>
      )}
      {!failed && address && (
        <div class="flex flex-col items-center gap-3">
          {historicalOnly ? (
            <Notice tone="warning">
              {payoutLabel ??
                'History only. A wallet restored from your backup could miss a payment to this address. For a new payment, choose an address with a copy button in Bitcoin addresses.'}
            </Notice>
          ) : (
            <div class="rounded-group border border-edge bg-white p-3">
              <QrCode value={address} label={`QR code for ${address}`} class="block size-36" />
            </div>
          )}
          <p ref={shownAddress} tabIndex={-1} class="max-w-80 text-center">
            <AddressText address={address} testId="receive-address" />
          </p>
          {lists && shown && (
            <AddressPlace
              place={listed.indexOf(shown) + 1}
              count={listed.length}
              title="Protected addresses"
              testId="protected-address-place"
              button={opener}
              onOpen={openList}
            >
              {listed.length > 1 && shown === primary && <Badge tone="accent">Primary</Badge>}
            </AddressPlace>
          )}
          {listsPayments && shownPayment && (
            <AddressPlace
              place={shownPayment.index + 1}
              count={payments.at(-1)?.index === payments.length - 1 ? payments.length : null}
              title="Bitcoin addresses"
              testId="payment-address-place"
              button={opener}
              onOpen={openList}
            >
              {shownPayment.used && <Badge>Used</Badge>}
            </AddressPlace>
          )}
          {listsPayments && shownPayment?.used && !historicalOnly && (
            <p class="max-w-72 text-center text-xs text-warning" data-testid="used-address-note">
              {usedAddressNote}
            </p>
          )}
          {onLedger && addressIndex !== undefined && (
            <LedgerCheck key={address} lane={lane} index={addressIndex} address={address} />
          )}
        </div>
      )}
    </>
  )

  // The button that copied says so itself, and one for another address starts over.
  const footer = !failed && address && !historicalOnly && (
    <div class={`grid gap-2 ${offersNew ? 'grid-cols-2' : ''}`}>
      <CopyButton key={address} value={address} label="Copy address" />
      {offersNew && (
        <Button
          variant="secondary"
          loading={busy === 'adding'}
          aria-disabled={busy !== null}
          onClick={addPaymentAddress}
        >
          New address
        </Button>
      )}
    </div>
  )

  if (singleAddress) {
    return (
      <Screen
        title="Receive"
        walletHeader="full"
        showCopyAddress={false}
        footer={footer}
        error={failed ? null : problem}
      >
        {contents}
      </Screen>
    )
  }

  return (
    <Screen
      title="Receive"
      walletHeader="full"
      showCopyAddress={false}
      footer={footer}
      error={failed ? null : problem}
    >
      <Tabs
        label="Address type"
        selected={lane}
        onSelect={setLane}
        tabs={[
          { value: 'payment', label: 'Bitcoin' },
          { value: 'ordinals', label: 'Protected' },
        ]}
        panelClass="flex flex-col gap-3"
      >
        {contents}
      </Tabs>
    </Screen>
  )
}

// Other wallets, a cosigner's or the user's own, don't keep a miniscript wallet's protected address apart.
function laneDescription(lane: Lane | null, shared: boolean): string {
  if (lane === 'payment') return 'For bitcoin. Use a fresh address each time.'
  if (lane === 'ordinals' && shared)
    return 'Saffron never spends it by default, but other wallets might.'
  if (lane === 'ordinals') return 'For inscriptions and rare sats.'

  return 'One address for bitcoin and inscriptions.'
}
