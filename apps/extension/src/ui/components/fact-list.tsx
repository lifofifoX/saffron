import type { ComponentChildren } from 'preact'

// What a sheet knows of one coin or transaction, a row each with a hairline between them: the fact's
// name on the left, its value and whatever acts on it on the right.
export function FactList({ children }: { children: ComponentChildren }) {
  return <dl class="flex flex-col divide-y divide-line text-[13px]">{children}</dl>
}

export function Fact({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <div class="flex min-h-10 items-center gap-3 py-1.5">
      <dt class="shrink-0 text-content-muted">{label}</dt>
      <dd class="flex min-w-0 flex-1 items-center justify-end gap-1 text-right">{children}</dd>
    </div>
  )
}
