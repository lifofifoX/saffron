import { formatBitcoin } from '../format/amount'
import { CheckIcon } from './icons'
import { TextInput } from './text-input'

// What Max sends, null until it can be worked out, and why when it can't be.
export type MaximumAmount = { sats: bigint | null; error: string | null }

export const unknownMaximum: MaximumAmount = { sats: null, error: null }

type AmountInputProps = {
  amount: string
  maximum: MaximumAmount | null // set while Max is pressed
  editableMaximum?: boolean
  error?: string | null | undefined
  hint?: string | undefined
  size?: 'medium' | 'large'
  autoFocus?: boolean
  onAmountChange: (amount: string) => void
  onMaximumChange: (pressed: boolean) => void
}

// The manual amount stays in the draft while the field displays a calculated maximum. Max is a
// switch: an outlined block, filled with the accent while it is on.
export function AmountInput({
  amount,
  maximum,
  editableMaximum = false,
  error,
  hint,
  size = 'medium',
  autoFocus = false,
  onAmountChange,
  onMaximumChange,
}: AmountInputProps) {
  return (
    <TextInput
      label="Amount (BTC)"
      size={size}
      value={maximum ? maximumText(maximum.sats, editableMaximum) : amount}
      inputMode="decimal"
      placeholder={maximum ? 'Maximum' : '0.00'}
      disabled={maximum !== null && !editableMaximum}
      error={maximum ? maximum.error : error}
      hint={hint}
      autoFocus={autoFocus}
      onValueChange={onAmountChange}
      trailing={
        <button
          type="button"
          aria-pressed={maximum !== null}
          onClick={() => onMaximumChange(maximum === null)}
          class={[
            'inline-flex h-8 items-center gap-1 rounded-[calc(var(--saffron-radius-control)-4px)] border px-3 text-xs font-semibold transition-colors',
            maximum
              ? 'border-accent bg-accent text-accent-content'
              : 'border-edge-strong text-accent-strong hover:bg-content/8',
          ].join(' ')}
        >
          {editableMaximum && maximum && <CheckIcon size={14} />}
          Max
        </button>
      }
    />
  )
}

function maximumText(sats: bigint | null, editable: boolean): string {
  if (sats === null) return editable ? '' : 'Maximum'

  return formatBitcoin(sats, { grouped: !editable })
}
