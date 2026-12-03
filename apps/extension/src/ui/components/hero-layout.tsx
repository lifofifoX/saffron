import type { ComponentChildren } from 'preact'

type HeroLayoutProps = {
  mark: ComponentChildren
  title: string
  description?: string
  actions: ComponentChildren
}

// A full screen with one message: the welcome and unlock screens.
export function HeroLayout({ mark, title, description, actions }: HeroLayoutProps) {
  return (
    <div class="flex h-full flex-col px-5 pt-12 pb-5">
      <div class="flex flex-1 flex-col gap-5">
        {mark}
        <div class="flex flex-col gap-2">
          <h1 class="text-[28px] leading-tight font-semibold tracking-tight">{title}</h1>
          {description && (
            <p class="max-w-72 text-sm leading-relaxed text-content-muted">{description}</p>
          )}
        </div>
      </div>
      <div class="flex flex-col gap-2">{actions}</div>
    </div>
  )
}
