import { placeholderClass } from '@saffron/ui'
import type { ComponentChildren } from 'preact'

// Where a list will be once the first sync ends.
export function SyncingPlaceholder() {
  return (
    <SyncingStatus class="flex flex-col gap-3">
      {[0, 1, 2].map((row) => (
        <span key={row} class={`h-11 ${placeholderClass}`} />
      ))}
    </SyncingStatus>
  )
}

// Where the address and its QR code will be once the first sync ends.
export function ReceivePlaceholder() {
  return (
    <SyncingStatus class="flex flex-col items-center gap-3">
      <span class="overflow-hidden rounded-group">
        <span class={`size-42 ${placeholderClass}`} />
      </span>
      <span class="flex flex-col items-center gap-2">
        <span class={`h-4 w-64 ${placeholderClass}`} />
        <span class={`h-4 w-40 ${placeholderClass}`} />
      </span>
    </SyncingStatus>
  )
}

function SyncingStatus({
  class: className,
  children,
}: {
  class: string
  children: ComponentChildren
}) {
  return (
    <div role="status" data-testid="syncing-placeholder" class={className}>
      <span class="sr-only">Syncing</span>
      {children}
    </div>
  )
}
