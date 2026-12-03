import { InvalidAddressError, networks, parseAddress } from '@saffron/core'
import { AddressText, Button, Checkbox, Notice, TextInput } from '@saffron/ui'
import type { TargetedSubmitEvent } from 'preact'
import { useEffect, useMemo, useState } from 'preact/hooks'
import {
  duplicateContactAddressMessage,
  maximumContactNameLength,
  ownWalletAddressMessage,
} from '../../../../shared/address-book'
import type { AddressBookCheck, AddressBookEntry } from '../../../../shared/wallet-types'
import { Screen } from '../../../components/screen'
import { lookalikeMessage } from '../../../format/recipient-check'
import { appState, errorMessage, perform, refreshAppState } from '../../../stores/app'
import type { ContactDraft } from '../../../stores/contact-draft'
import { SettingsSection } from '../settings-section'

type ContactFormScreenProps = {
  draft: ContactDraft
  onChange: (draft: ContactDraft) => void
  onSaved: (entry: AddressBookEntry) => void
  onBack: () => void
}

type AddressValidation = {
  trimmed: string
  syntaxError: string | null
  check: AddressBookCheck | null
  checking: boolean
  checkError: string | null
}

// Checks syntax locally and asks the service worker about own wallets, duplicates and lookalikes
// whenever a valid address is entered.
function useCheckedAddress(value: string, excludeContactId: string | null): AddressValidation {
  const networkName = appState.value?.settings.network ?? 'mainnet'
  const network = networks[networkName]
  const trimmed = value.trim()
  const syntaxError = useMemo(() => {
    if (!trimmed) return null

    try {
      parseAddress(trimmed, network)
      return null
    } catch (error) {
      if (error instanceof InvalidAddressError) return error.message
      throw error
    }
  }, [trimmed, network])

  const [state, setState] = useState<{
    address: string
    check: AddressBookCheck | null
    error: string | null
  }>({ address: '', check: null, error: null })

  useEffect(() => {
    if (!trimmed || syntaxError) return

    let current = true

    perform('addressBook.checkAddress', { address: trimmed, excludeContactId })
      .then((check) => {
        if (current) setState({ address: trimmed, check, error: null })
      })
      .catch((caught) => {
        if (current) setState({ address: trimmed, check: null, error: errorMessage(caught) })
      })

    return () => {
      current = false
    }
  }, [trimmed, syntaxError, excludeContactId, networkName])

  const settled = trimmed !== '' && syntaxError === null && state.address === trimmed

  return {
    trimmed,
    syntaxError,
    check: settled ? state.check : null,
    checking: trimmed !== '' && syntaxError === null && !settled,
    checkError: settled ? state.error : null,
  }
}

export function ContactFormScreen({ draft, onChange, onSaved, onBack }: ContactFormScreenProps) {
  const { id, name, bitcoinAddress, ordinalsAddress } = draft
  const [showBitcoinProblem, setShowBitcoinProblem] = useState(false)
  const [showOrdinalsProblem, setShowOrdinalsProblem] = useState(false)
  const [lookalikeChecked, setLookalikeChecked] = useState(false)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const bitcoin = useCheckedAddress(bitcoinAddress, id)
  const ordinals = useCheckedAddress(ordinalsAddress, id)

  // Reset lookalike acknowledgement whenever either address changes.
  useEffect(() => {
    setLookalikeChecked(false)
  }, [bitcoin.trimmed, ordinals.trimmed])

  const hasAddress = bitcoin.trimmed !== '' || ordinals.trimmed !== ''
  const blocked =
    isBlocking(bitcoin.check) ||
    isBlocking(ordinals.check) ||
    bitcoin.checkError !== null ||
    ordinals.checkError !== null
  const lookalikeCount =
    Number(bitcoin.check?.kind === 'lookalike') + Number(ordinals.check?.kind === 'lookalike')
  const needsLookalikeCheck = lookalikeCount > 0
  const ready =
    name.trim().length > 0 &&
    hasAddress &&
    bitcoin.syntaxError === null &&
    ordinals.syntaxError === null &&
    !bitcoin.checking &&
    !ordinals.checking &&
    !blocked &&
    (!needsLookalikeCheck || lookalikeChecked)

  async function submit(event: TargetedSubmitEvent<HTMLFormElement>) {
    event.preventDefault()

    if (saving || !ready) return

    const form = event.currentTarget
    setSaving(true)
    setProblem(null)

    try {
      const saved = await perform('addressBook.save', {
        ...(id === null ? {} : { id }),
        name: name.trim(),
        bitcoinAddress: bitcoin.trimmed || null,
        ordinalsAddress: ordinals.trimmed || null,
        lookalikeChecked,
      })

      await refreshAppState()
      if (form.isConnected) onSaved(saved)
    } catch (caught) {
      setProblem(errorMessage(caught))
      setSaving(false)
    }
  }

  return (
    <form class="contents" onSubmit={submit}>
      <Screen
        title={id ? 'Edit contact' : 'Add contact'}
        onBack={onBack}
        error={problem}
        footer={
          <Button type="submit" fullWidth loading={saving} disabled={!ready}>
            {id ? 'Save changes' : 'Save contact'}
          </Button>
        }
      >
        <TextInput
          label="Name"
          value={name}
          placeholder="Alice"
          maxLength={maximumContactNameLength}
          disabled={saving}
          autoFocus
          onValueChange={(name) => onChange({ ...draft, name })}
        />

        <SettingsSection title="Addresses">
          <div class="flex flex-col gap-3">
            <div class="flex flex-col gap-2">
              <TextInput
                label="Bitcoin address"
                labelMark={
                  <span class="size-1.5 shrink-0 rounded-full bg-bitcoin" aria-hidden="true" />
                }
                disabled={saving}
                value={bitcoinAddress}
                placeholder="For bitcoin"
                monospace
                error={showBitcoinProblem ? bitcoin.syntaxError : null}
                onBlur={() => setShowBitcoinProblem(true)}
                onPaste={() => setShowBitcoinProblem(true)}
                onValueChange={(bitcoinAddress) => {
                  if (bitcoinAddress.trim() === '') setShowBitcoinProblem(false)
                  onChange({ ...draft, bitcoinAddress })
                }}
              />
              <AddressCheckNotice validation={bitcoin} />
            </div>

            <div class="flex flex-col gap-2">
              <TextInput
                label="Protected address"
                labelMark={
                  <span class="size-1.5 shrink-0 rounded-full bg-ordinals" aria-hidden="true" />
                }
                disabled={saving}
                value={ordinalsAddress}
                placeholder="For inscriptions and rare sats"
                monospace
                error={showOrdinalsProblem ? ordinals.syntaxError : null}
                onBlur={() => setShowOrdinalsProblem(true)}
                onPaste={() => setShowOrdinalsProblem(true)}
                onValueChange={(ordinalsAddress) => {
                  if (ordinalsAddress.trim() === '') setShowOrdinalsProblem(false)
                  onChange({ ...draft, ordinalsAddress })
                }}
              />
              <AddressCheckNotice validation={ordinals} />
            </div>
          </div>
        </SettingsSection>

        {needsLookalikeCheck && (
          <label class="flex items-center gap-2 text-sm">
            <Checkbox
              checked={lookalikeChecked}
              disabled={saving}
              onCheckedChange={setLookalikeChecked}
            />
            {lookalikeCount === 1 ? 'I checked this address' : 'I checked these addresses'}
          </label>
        )}
      </Screen>
    </form>
  )
}

function isBlocking(check: AddressBookCheck | null): boolean {
  return check?.kind === 'own-wallet' || check?.kind === 'duplicate'
}

function AddressCheckNotice({ validation }: { validation: AddressValidation }) {
  if (validation.checkError) return <Notice tone="danger">{validation.checkError}</Notice>
  if (!validation.check || validation.check.kind === 'ok') return null

  switch (validation.check.kind) {
    case 'own-wallet':
      return <Notice tone="info">{ownWalletAddressMessage(validation.check.walletName)}</Notice>
    case 'duplicate':
      return (
        <Notice tone="warning">
          {duplicateContactAddressMessage(validation.check.contactName)}
        </Notice>
      )
    case 'lookalike':
      return (
        <Notice tone="danger">
          <span>
            {lookalikeMessage(validation.check.similarLabel, validation.check.similarIsOwn)}
          </span>
          <span class="mt-2 block">
            <AddressText address={validation.check.similar} />
          </span>
        </Notice>
      )
  }
}
