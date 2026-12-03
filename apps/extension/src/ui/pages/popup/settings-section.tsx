import type { ComponentChildren } from 'preact'

type SettingsSectionProps = {
  title: string
  aside?: ComponentChildren
  children: ComponentChildren
}

export function SettingsSection({ title, aside, children }: SettingsSectionProps) {
  return (
    <section aria-label={title} class="flex flex-col gap-2 pt-1">
      <div class="flex min-h-6 items-center justify-between gap-3">
        <h2 class="text-[13px] font-medium">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  )
}

// One setting on a line: its name, and a compact control beside it.
export function SettingsRow({ title, children }: { title: string; children: ComponentChildren }) {
  return (
    <div class="flex min-h-11 items-center justify-between gap-3 py-1.5">
      <span class="text-[13px] font-medium">{title}</span>
      {children}
    </div>
  )
}
