import type { ComponentChildren } from 'preact'

type NoticeTone = 'danger' | 'warning' | 'info'

const toneClasses: Record<NoticeTone, string> = {
  danger: 'border-danger/30 bg-danger/10 text-danger',
  warning: 'border-warning/30 bg-warning/10 text-warning',
  info: 'border-edge bg-content/5 text-content-muted',
}

export function Notice({
  tone = 'danger',
  children,
}: {
  tone?: NoticeTone
  children: ComponentChildren
}) {
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      class={`rounded-group border px-3 py-2.5 text-xs leading-relaxed ${toneClasses[tone]}`}
    >
      {children}
    </div>
  )
}
