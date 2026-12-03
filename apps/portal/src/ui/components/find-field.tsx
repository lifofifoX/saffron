import { SearchIcon } from '@saffron/ui'

type FindFieldProps = {
  value: string
  class?: string
  autoFocus?: boolean
  onValueChange: (value: string) => void
  onEnter?: () => void
}

// Where a name is typed to find its wallet in a long list.
export function FindField({
  value,
  class: classes,
  autoFocus,
  onValueChange,
  onEnter,
}: FindFieldProps) {
  function pressed(event: KeyboardEvent) {
    if (event.key !== 'Enter') return

    event.preventDefault()
    onEnter?.()
  }

  return (
    <label
      class={[
        'sunk flex h-8 items-center gap-2 rounded-control border border-edge px-2.5',
        'text-content-faint transition-colors focus-within:border-content-muted',
        classes ?? '',
      ].join(' ')}
    >
      <SearchIcon size={14} />
      <input
        type="text"
        autocomplete="off"
        spellcheck={false}
        autofocus={autoFocus}
        aria-label="Find a wallet"
        placeholder="Find a wallet"
        value={value}
        onInput={(event) => onValueChange(event.currentTarget.value)}
        onKeyDown={pressed}
        class="min-w-0 flex-1 bg-transparent text-[13px] text-content placeholder:text-content-faint focus:outline-none"
      />
    </label>
  )
}
