import { useBackdropPress } from '@saffron/ui'
import type { ComponentChildren } from 'preact'
import { useLayoutEffect, useRef } from 'preact/hooks'

type SheetProps = {
  open: boolean
  title: string // names the dialog, and heads it unless the sheet brings a heading of its own
  heading?: ComponentChildren
  onClose: () => void
  children: ComponentChildren
}

// How a sheet looks and rises: at the window's bottom, as wide as the page in a tab or the side
// panel, on a sheet's tones, with an edge at the top, over a scrim that blurs the page a little.
const sheetClass = [
  'mx-auto mt-auto mb-0 w-full max-w-xl rounded-t-sheet bg-surface p-0 text-content',
  'sheet-tones sheet-edge',
  'rise-pace transition-[translate] motion-safe:starting:open:translate-y-full',
  'backdrop:rise-pace backdrop:bg-scrim backdrop:backdrop-blur-[3px] backdrop:transition-opacity',
  'motion-safe:starting:open:backdrop:opacity-0',
].join(' ')

export function Sheet({ open, title, heading, onClose, children }: SheetProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const backdropPress = useBackdropPress(onClose)

  // Before paint, so a closing sheet never shows a frame without its content.
  useLayoutEffect(() => {
    const dialog = dialogRef.current

    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  return (
    <dialog
      ref={dialogRef}
      aria-label={title}
      onClose={onClose}
      {...backdropPress}
      class={sheetClass}
    >
      <div class="flex flex-col gap-3 px-5 pt-2.5 pb-5">
        <div class="mx-auto mb-1 h-1 w-9 rounded-full bg-content/20" aria-hidden="true" />
        {heading ?? <h2 class="text-base font-semibold">{title}</h2>}
        {children}
      </div>
    </dialog>
  )
}
