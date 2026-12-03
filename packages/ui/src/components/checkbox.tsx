type CheckboxProps = {
  checked: boolean
  disabled?: boolean
  label?: string // for a box without text beside it
  class?: string
  onCheckedChange: (checked: boolean) => void
}

// Shows what the caller says, so a change the caller holds back, such as picking a protected coin
// before it's confirmed, leaves the box as it was.
export function Checkbox({
  checked,
  disabled = false,
  label,
  class: extraClasses = '',
  onCheckedChange,
}: CheckboxProps) {
  return (
    <input
      type="checkbox"
      checked={checked}
      disabled={disabled}
      aria-label={label}
      onChange={(event) => {
        event.currentTarget.checked = checked
        onCheckedChange(!checked)
      }}
      class={[
        'grid size-4 shrink-0 cursor-pointer appearance-none place-content-center rounded-[calc(var(--saffron-radius-control)/3)] border border-content-faint',
        'bg-surface transition-colors hover:border-content-muted checked:border-accent checked:bg-accent',
        'disabled:cursor-default disabled:opacity-60',
        'before:size-2.5 before:scale-0 before:bg-accent-content before:transition-transform',
        'before:[clip-path:polygon(14%_44%,0_65%,50%_100%,100%_16%,80%_0%,43%_62%)]',
        'checked:before:scale-100',
        extraClasses,
      ].join(' ')}
    />
  )
}
