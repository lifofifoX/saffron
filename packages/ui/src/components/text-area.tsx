import type { ComponentChildren } from 'preact'
import { useId } from 'preact/hooks'
import { useFocusOnMount } from '../hooks/focus-on-mount'
import { fieldClasses } from './field-classes'

type TextAreaProps = {
  label: string
  value: string
  placeholder?: string
  hint?: string
  aside?: ComponentChildren // at the end of the label's row, such as a control that fills the text
  rows?: number
  autoFocus?: boolean
  onValueChange: (value: string) => void
}

export function TextArea({
  label,
  value,
  placeholder,
  hint,
  aside,
  rows = 4,
  autoFocus = false,
  onValueChange,
}: TextAreaProps) {
  const id = useId()
  const textArea = useFocusOnMount<HTMLTextAreaElement>(autoFocus)
  const descriptionId = `${id}-description`

  return (
    <div class="flex flex-col gap-1.5">
      <div class="flex items-center justify-between gap-3">
        <label for={id} class="text-xs font-medium text-content-muted">
          {label}
        </label>
        {aside}
      </div>
      <textarea
        id={id}
        value={value}
        rows={rows}
        placeholder={placeholder}
        ref={textArea}
        spellcheck={false}
        autocomplete="off"
        aria-describedby={hint ? descriptionId : undefined}
        onInput={(event) => onValueChange(event.currentTarget.value)}
        class={[
          'resize-none px-3 py-2 font-mono text-sm text-content placeholder:text-content-muted',
          fieldClasses(false),
        ].join(' ')}
      />
      {hint && (
        <p id={descriptionId} class="text-xs text-content-muted">
          {hint}
        </p>
      )}
    </div>
  )
}
