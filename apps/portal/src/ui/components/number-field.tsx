import { TextInput } from '@saffron/ui'

type NumberFieldProps = {
  label: string
  value: number
  hint?: string
  onValueChange: (value: number) => void
}

// Holds whole numbers. An empty or unreadable field is NaN, which the template check refuses.
export function NumberField({ label, value, hint, onValueChange }: NumberFieldProps) {
  return (
    <TextInput
      label={label}
      value={Number.isNaN(value) ? '' : String(value)}
      hint={hint}
      inputMode="decimal"
      onValueChange={(text) => onValueChange(/^\d+$/.test(text) ? Number(text) : Number.NaN)}
    />
  )
}
