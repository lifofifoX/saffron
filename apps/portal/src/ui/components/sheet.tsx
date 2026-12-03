import { CloseIcon, useBackdropPress } from '@saffron/ui'
import type { ComponentChildren } from 'preact'
import { useLayoutEffect, useRef } from 'preact/hooks'
import { iconButtonClass } from './icon-button-class'

type SheetProps = {
  label: string // names the dialog
  heading: ComponentChildren
  tools?: ComponentChildren // beside the button that closes it
  onClose: () => void
  children: ComponentChildren
}

// On desktop (lg+) slides in as a right-hand inspector drawer so the wallet stays visible behind
// the scrim; on narrower viewports opens centered as a modal sheet.
const sheetClass = [
  'afloat m-auto max-h-[calc(100dvh-2.5rem)] w-[calc(100%-2rem)] max-w-xl flex-col overflow-hidden open:flex',
  'rounded-group border border-edge bg-surface p-0 text-content',
  'transition-[opacity,translate] duration-200 ease-settle',
  'motion-safe:starting:open:translate-y-3 motion-safe:starting:open:opacity-0',
  'lg:my-0 lg:mr-0 lg:ml-auto lg:h-dvh lg:max-h-dvh lg:w-full lg:max-w-[31rem] lg:rounded-none lg:border-y-0 lg:border-r-0 lg:border-l lg:border-line',
  'lg:motion-safe:starting:open:translate-y-0 lg:motion-safe:starting:open:translate-x-8',
  'backdrop:bg-scrim backdrop:backdrop-blur-[3px] backdrop:transition-opacity backdrop:duration-200',
  'motion-safe:starting:open:backdrop:opacity-0',
].join(' ')

// What opens over a page and gives it back: shown while it is drawn, and closed by its button,
// Escape or a press on the page behind it. Each closes the dialog, which gives the focus back to
// what opened it and then tells its owner.
export function Sheet({ label, heading, tools, onClose, children }: SheetProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const close = () => dialog.current?.close()
  const backdropPress = useBackdropPress(close)

  useLayoutEffect(() => {
    dialog.current?.showModal()
  }, [])

  return (
    <dialog ref={dialog} aria-label={label} onClose={onClose} {...backdropPress} class={sheetClass}>
      <div class="flex shrink-0 items-start justify-between gap-4 border-b border-line px-6 py-5">
        <div class="min-w-0 flex-1">{heading}</div>
        <div class="-mt-1 -mr-2 flex shrink-0 items-center gap-0.5">
          {tools}
          <button type="button" aria-label="Close" class={iconButtonClass} onClick={close}>
            <CloseIcon size={16} />
          </button>
        </div>
      </div>
      <div class="min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>
    </dialog>
  )
}
