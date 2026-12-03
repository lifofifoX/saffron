import type { ComponentChildren } from 'preact'

export function InfoRow({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <section class="grid gap-2.5 py-4 first:pt-0 last:pb-0 md:grid-cols-[7.5rem_minmax(0,1fr)] md:gap-6">
      <h4 class="text-xs font-medium text-content-muted md:pt-1.5">{label}</h4>
      <div class="flex min-w-0 flex-col gap-2.5">{children}</div>
    </section>
  )
}
