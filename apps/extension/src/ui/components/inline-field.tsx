import { useEffect, useRef, useState } from 'preact/hooks'

type InlineFieldProps = {
  label: string
  value: string
  maxLength: number
  placeholder?: string
  textClass: string // the text's size and weight, matching what the field stands in for
  onSave: (value: string) => Promise<void>
  onCancel: () => void
}

// Edits a text where it sits, on an underline. Enter, or leaving the field, saves a changed value;
// Escape keeps the old one.
export function InlineField({
  label,
  value,
  maxLength,
  placeholder,
  textClass,
  onSave,
  onCancel,
}: InlineFieldProps) {
  const [draft, setDraft] = useState(value)
  const [saving, setSaving] = useState(false)
  const finished = useRef(false)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])

  function finish(event?: Event) {
    event?.preventDefault()

    if (finished.current) return

    finished.current = true

    const trimmed = draft.trim()

    if (trimmed === '' || trimmed === value) {
      onCancel()
      return
    }

    setSaving(true)
    onSave(trimmed)
  }

  function cancel(event: KeyboardEvent) {
    if (event.key !== 'Escape') return

    event.preventDefault()
    finished.current = true
    onCancel()
  }

  return (
    <form class="min-w-0 flex-1" onSubmit={finish}>
      <input
        ref={input}
        aria-label={label}
        value={draft}
        maxLength={maxLength}
        placeholder={placeholder}
        disabled={saving}
        spellcheck={false}
        onInput={(event) => setDraft(event.currentTarget.value)}
        onKeyDown={cancel}
        onBlur={() => finish()}
        class={[
          'h-7 w-full border-0 border-b border-content-faint bg-transparent px-0 text-content',
          'placeholder:font-normal placeholder:text-content-muted',
          'transition-colors focus:border-content-muted focus:outline-none disabled:opacity-60',
          textClass,
        ].join(' ')}
      />
    </form>
  )
}
