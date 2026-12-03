type SelectProps<Value extends string | number> = {
  label: string
  options: { value: Value; label: string; disabled?: boolean }[]
  selected: Value
  size?: 'small' | 'medium' // small sits beside a label; medium fills a form's width
  disabled?: boolean
  onSelect: (value: Value) => void
}

// A customizable select, sunk as a field is: the browser draws the picker in our styles and keeps
// its own keyboard, focus and dismissal. A browser without it shows its usual one.
export function Select<Value extends string | number>({
  label,
  options,
  selected,
  size = 'small',
  disabled = false,
  onSelect,
}: SelectProps<Value>) {
  return (
    <span class={`relative ${size === 'small' ? 'inline-flex' : 'flex w-full'}`}>
      <select
        aria-label={label}
        value={String(selected)}
        disabled={disabled}
        onChange={(event) => {
          const picked = options[event.currentTarget.selectedIndex]

          if (picked) onSelect(picked.value)
        }}
        class={[
          'peer appearance-none supports-[appearance:base-select]:[appearance:base-select]',
          'sunk items-center rounded-control border border-edge text-content [&::picker-icon]:hidden',
          size === 'small'
            ? 'h-8 pr-7 pl-2.5 text-xs font-medium'
            : 'h-10 w-full pr-9 pl-3 text-sm',
          'transition-colors hover:border-content-faint focus:outline-none focus-visible:border-content-muted',
          '[&:open]:border-content-muted disabled:opacity-60 disabled:hover:border-edge',
          '[&::picker(select)]:[appearance:base-select] [&::picker(select)]:my-1',
          '[&::picker(select)]:[position-area:bottom_span-left]',
          '[&::picker(select)]:[position-try-fallbacks:flip-block]',
          '[&::picker(select)]:afloat [&::picker(select)]:rounded-group',
          '[&::picker(select)]:bg-popover [&::picker(select)]:px-[calc(var(--saffron-radius-control)/3)] [&::picker(select)]:py-1 [&::picker(select)]:text-content',
        ].join(' ')}
      >
        {options.map((option) => (
          <option
            key={option.value}
            value={String(option.value)}
            disabled={option.disabled}
            class={[
              'flex items-center gap-2 rounded-control px-3 py-2 text-sm font-normal transition-colors',
              'hover:bg-content/8 focus-visible:bg-content/8 focus-visible:outline-none',
              'checked:font-semibold disabled:text-content-muted disabled:hover:bg-transparent',
              '[&::checkmark]:text-content-muted',
            ].join(' ')}
          >
            {option.label}
          </option>
        ))}
      </select>
      <svg
        width="12"
        height="12"
        viewBox="0 0 12 12"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
        class={[
          'pointer-events-none absolute top-1/2 -mt-1.5 text-content-muted transition-transform',
          'peer-[:open]:rotate-180',
          size === 'small' ? 'right-2' : 'right-3',
        ].join(' ')}
      >
        <path d="M3 4.5 6 7.5 9 4.5" />
      </svg>
    </span>
  )
}
