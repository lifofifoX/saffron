import type { ComponentChildren } from 'preact'

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'
type BadgeSize = 'small' | 'medium'

const toneClasses: Record<BadgeTone, string> = {
  neutral: 'bg-surface-raised text-content-muted',
  accent: 'bg-tag-accent text-tag-accent-content',
  success: 'bg-success/15 text-success',
  warning: 'bg-warning/15 text-warning',
  danger: 'bg-danger/15 text-danger',
}

// The medium one has room for a mark before its words: a key, a tick, a dot.
const sizeClasses: Record<BadgeSize, string> = {
  small: 'inline-block h-4.5 px-1.5 text-[11px] leading-4.5',
  medium: 'inline-flex h-6 items-center gap-1.5 px-2 text-xs',
}

// A tag that says what something is, squarer and smaller than anything that can be pressed. One
// line, whole; one with a title, such as text from anyone, is cut to the width it has instead.
export function Badge({
  tone = 'neutral',
  size = 'small',
  title,
  children,
}: {
  tone?: BadgeTone
  size?: BadgeSize
  title?: string
  children: ComponentChildren
}) {
  return (
    <span
      class={`rounded-[calc(var(--saffron-radius-control)/2)] font-semibold whitespace-nowrap ${sizeClasses[size]} ${title ? 'min-w-0 max-w-full truncate' : 'shrink-0'} ${toneClasses[tone]}`}
      title={title}
    >
      {children}
    </span>
  )
}
