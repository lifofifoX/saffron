import { InvalidAddressError, networks, parseAddress } from '@saffron/core'
import { AddressBookIcon, Button, TextInput } from '@saffron/ui'
import { useMemo, useState } from 'preact/hooks'
import { addressBook, appState } from '../../../stores/app'

import { RecipientPicker } from './recipient-picker'

// Review and Max need a valid address. Let someone finish typing before showing the error.
export function useRecipientInput(
  value: string,
  onChange: (value: string) => void,
  kind: 'bitcoin' | 'inscription',
  { autoFocus = true, disabled }: { autoFocus?: boolean; disabled: boolean },
) {
  const [choosing, setChoosing] = useState(false)
  const [showProblem, setShowProblem] = useState(false)
  const network = networks[appState.value?.settings.network ?? 'mainnet']
  const address = value.trim()
  const problem = useMemo(() => {
    if (!address) return null

    try {
      parseAddress(address, network)
      return null
    } catch (error) {
      if (error instanceof InvalidAddressError) return error.message
      throw error
    }
  }, [address, network])

  return {
    valid: address !== '' && problem === null,
    picker: choosing ? (
      <RecipientPicker
        kind={kind}
        onBack={() => setChoosing(false)}
        onPick={(address) => {
          onChange(address)
          setChoosing(false)
        }}
      />
    ) : null,
    field: (
      <>
        <TextInput
          label="Recipient address"
          value={value}
          placeholder="Enter a bitcoin address"
          monospace
          autoFocus={autoFocus}
          disabled={disabled}
          error={showProblem ? problem : null}
          onBlur={() => setShowProblem(true)}
          onPaste={() => setShowProblem(true)}
          onValueChange={onChange}
        />
        {addressBook.value.length > 0 && (
          <Button variant="secondary" disabled={disabled} onClick={() => setChoosing(true)}>
            <AddressBookIcon size={16} />
            Choose contact
          </Button>
        )}
      </>
    ),
  }
}
