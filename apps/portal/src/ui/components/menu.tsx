import { menuRowClass } from '@saffron/ui'
import type { ComponentChildren } from 'preact'
import { useRef } from 'preact/hooks'

// The portal's pages allow no style attribute, so each menu names its anchor in a class.
const anchors = {
  wallet: { button: '[anchor-name:--wallet-menu]', panel: '[position-anchor:--wallet-menu]' },
  account: { button: '[anchor-name:--account-menu]', panel: '[position-anchor:--account-menu]' },
  proposal: { button: '[anchor-name:--proposal-menu]', panel: '[position-anchor:--proposal-menu]' },
} as const

const sides = {
  left: '[position-area:bottom_span-right] origin-top-left',
  right: '[position-area:bottom_span-left] origin-top-right',
} as const

const focusable = 'a[href], button:enabled, input:enabled'

type MenuAnchor = keyof typeof anchors

// A row of the portal's menus, one height whether it is a link, a button or a file to pick.
export const menuItemClass = `${menuRowClass} flex h-9 w-full items-center gap-2.5 text-left disabled:text-content-muted`

type MenuButtonProps = {
  menu: string // the id of the box it opens
  anchor: MenuAnchor
  class: string
  label?: string // for a button that is only an icon
  testId?: string
  children: ComponentChildren
}

// What opens a menu. The browser closes the menu on Escape or a click elsewhere.
export function MenuButton({
  menu,
  anchor,
  class: classes,
  label,
  testId,
  children,
}: MenuButtonProps) {
  return (
    <button
      type="button"
      popovertarget={menu}
      aria-haspopup="true"
      aria-label={label}
      title={label}
      data-testid={testId}
      class={`${classes} ${anchors[anchor].button}`}
    >
      {children}
    </button>
  )
}

type MenuPanelProps = {
  id: string
  anchor: MenuAnchor
  label: string
  role: 'menu' | 'dialog' // a dialog holds more than options: a field, links
  side: keyof typeof sides // the edge of its button the box lines up with
  class: string // how wide it is
  onClose?: () => void
  children: (close: () => void) => ComponentChildren
}

// The box that drops under its button. Opening focuses what it marks with autofocus, or its first
// row, and the arrow keys move between its rows.
export function MenuPanel({
  id,
  anchor,
  label,
  role,
  side,
  class: classes,
  onClose,
  children,
}: MenuPanelProps) {
  const panel = useRef<HTMLDivElement>(null)

  function rows(): HTMLElement[] {
    return [...(panel.current?.querySelectorAll<HTMLElement>(focusable) ?? [])]
  }

  function toggled(event: Event) {
    if ((event as ToggleEvent).newState !== 'open') {
      onClose?.()
      return
    }

    if (!panel.current?.contains(document.activeElement)) rows()[0]?.focus()
  }

  function moveFocus(event: KeyboardEvent) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return

    event.preventDefault()

    const all = rows()
    const current = all.indexOf(document.activeElement as HTMLElement)
    const step = event.key === 'ArrowDown' ? 1 : -1

    all[(current + step + all.length) % all.length]?.focus()
  }

  const box = {
    id,
    ref: panel,
    popover: 'auto' as const,
    'aria-label': label,
    onToggle: toggled,
    onKeyDown: moveFocus,
    class: [
      'afloat m-0 mt-1 rounded-group bg-popover/85 p-1.5 text-content',
      'backdrop-blur-xl backdrop-saturate-150 [inset:auto] [position-try-fallbacks:flip-block]',
      'transition-[opacity,scale] duration-150 ease-out',
      'motion-safe:starting:open:scale-95 motion-safe:starting:open:opacity-0',
      anchors[anchor].panel,
      sides[side],
      classes,
    ].join(' '),
  }
  const rowsShown = children(() => panel.current?.hidePopover())

  if (role === 'menu') {
    return (
      <div role="menu" {...box}>
        {rowsShown}
      </div>
    )
  }

  return (
    <div role="dialog" {...box}>
      {rowsShown}
    </div>
  )
}
