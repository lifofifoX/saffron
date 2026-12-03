import type { ComponentChildren } from 'preact'
import { useId } from 'preact/hooks'
import { useFocusOnMount } from '../hooks/focus-on-mount'
import { fieldClasses } from './field-classes'

type TextInputProps = {
  label: string
  labelMark?: ComponentChildren // a subtle mark before the label, such as a lane dot
  value?: string
  type?: 'text' | 'password' | 'secret' // a secret is masked but never offered to a password manager
  placeholder?: string | undefined
  hint?: string | undefined
  error?: string | null | undefined
  monospace?: boolean
  size?: 'medium' | 'large' // large is for the one number a form is about, like an amount to send
  disabled?: boolean
  autoFocus?: boolean
  maxLength?: number | undefined
  inputMode?: 'text' | 'decimal'
  trailing?: ComponentChildren
  onBlur?: (() => void) | undefined
  onPaste?: (() => void) | undefined
  onValueChange?: (value: string) => void
}

export function TextInput({
  label,
  labelMark,
  value,
  type = 'text',
  placeholder,
  hint,
  error,
  monospace = false,
  size = 'medium',
  disabled = false,
  autoFocus = false,
  maxLength,
  inputMode = 'text',
  trailing,
  onBlur,
  onPaste,
  onValueChange,
}: TextInputProps) {
  const id = useId()
  const input = useFocusOnMount<HTMLInputElement>(autoFocus)
  const descriptionId = `${id}-description`
  const description = error ?? hint
  const inputAttributes = {
    id,
    ref: input,
    value,
    placeholder,
    disabled,
    maxLength,
    spellcheck: false,
    'aria-invalid': Boolean(error),
    'aria-describedby': description ? descriptionId : undefined,
    onBlur,
    onPaste,
    onInput: (event: { currentTarget: HTMLInputElement }) =>
      onValueChange?.(event.currentTarget.value),
    class: [
      'w-full px-3 text-content placeholder:text-content-muted disabled:opacity-50',
      size === 'large'
        ? 'h-14 text-[26px] font-semibold tracking-tight tabular-nums placeholder:text-content-faint'
        : 'h-10 text-sm',
      fieldClasses(Boolean(error)),
      monospace ? 'font-mono text-[13px] placeholder:font-sans placeholder:text-sm' : '',
      trailing ? 'pr-16' : '',
    ].join(' '),
  }

  return (
    <div class="flex flex-col gap-1.5">
      <label
        for={id}
        class={
          labelMark
            ? 'flex items-center gap-1.5 text-xs font-medium text-content-muted'
            : 'text-xs font-medium text-content-muted'
        }
      >
        {labelMark}
        {label}
      </label>
      {/* The row and what trails the field carry names a stylesheet can hold on to, as the
          extension's does to set the amount field on Send's card. */}
      <div class="relative flex items-center" data-field-row>
        {type === 'password' && (
          <input type="password" autocomplete="current-password" {...inputAttributes} />
        )}
        {type === 'secret' && <input type="password" autocomplete="off" {...inputAttributes} />}
        {type === 'text' && (
          <input type="text" autocomplete="off" inputMode={inputMode} {...inputAttributes} />
        )}
        {trailing && (
          <div class={`absolute ${size === 'large' ? 'right-2' : 'right-1'}`} data-field-trailing>
            {trailing}
          </div>
        )}
      </div>
      {description && (
        <p id={descriptionId} class={`text-xs ${error ? 'text-danger' : 'text-content-muted'}`}>
          {description}
        </p>
      )}
    </div>
  )
}
