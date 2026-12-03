import type { ComponentChildren } from 'preact'

type IconButtonProps = {
  label: string
  onClick: () => void
  children: ComponentChildren
}

export function IconButton({ label, onClick, children }: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      class={[
        'flex size-9 shrink-0 items-center justify-center rounded-full text-content-muted',
        'transition-colors hover:bg-content/8 hover:text-content',
      ].join(' ')}
    >
      {children}
    </button>
  )
}
