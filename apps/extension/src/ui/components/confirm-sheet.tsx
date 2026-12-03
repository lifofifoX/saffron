import { Button, Notice } from '@saffron/ui'
import type { ComponentChildren } from 'preact'
import { useSettledWindow } from '../hooks/settled-window'
import { Sheet } from './sheet'

type ConfirmSheetProps = {
  open: boolean
  title: string
  confirmLabel: string
  busy?: boolean
  error?: string | null
  onConfirm: () => void
  onClose: () => void
  children: ComponentChildren
}

// Asks before a destructive action, which runs only from here.
export function ConfirmSheet({
  open,
  title,
  confirmLabel,
  busy = false,
  error = null,
  onConfirm,
  onClose,
  children,
}: ConfirmSheetProps) {
  return (
    <Sheet open={open} title={title} onClose={onClose}>
      <div class="text-sm text-content-muted">{children}</div>
      {error && <Notice>{error}</Notice>}
      {open && (
        <ConfirmButtons
          confirmLabel={confirmLabel}
          busy={busy}
          onConfirm={onConfirm}
          onClose={onClose}
        />
      )}
    </Sheet>
  )
}

type ConfirmButtonsProps = Pick<ConfirmSheetProps, 'confirmLabel' | 'onConfirm' | 'onClose'> & {
  busy: boolean
}

// Any other extension can open one of Saffron's pages in a window it places, with no permission,
// so the click that opens the sheet and the one that confirms could both be clicks a page lured,
// as the two of a double-click. The button waits as an approval window's Approve does, from the
// moment the sheet opens: these mount with it.
function ConfirmButtons({ confirmLabel, busy, onConfirm, onClose }: ConfirmButtonsProps) {
  const settled = useSettledWindow()

  return (
    <div class="grid grid-cols-2 gap-2">
      <Button variant="secondary" disabled={busy} onClick={onClose}>
        Cancel
      </Button>
      <Button
        variant="danger"
        loading={busy}
        aria-disabled={!settled.settled}
        // A click never focuses it, so a refused one can't leave a key on it.
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          if (settled.allowsPress()) onConfirm()
        }}
      >
        {confirmLabel}
      </Button>
    </div>
  )
}
