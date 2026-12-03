import { MoreIcon, menuRowClass } from '@saffron/ui'
import type { ComponentChildren } from 'preact'
import { useEffect, useId, useRef } from 'preact/hooks'

export type MenuItem = {
  label: string
  icon: ComponentChildren
  onSelect: () => void
  danger?: boolean
  unavailable?: string // why the item can't be picked now
}

type MenuProps = {
  label: string
  items: MenuItem[]
  icon?: ComponentChildren // drawn in the button instead of ⋯
}

type MenuShellProps = {
  label: string
  icon?: ComponentChildren
  panelClass?: string // how wide the box is and where it drops, beside the button unless said
  opensOnHover?: boolean // a mouse over the button opens the box too
  onToggle?: (open: boolean) => void
  children: (close: () => void) => ComponentChildren // the rows, each a button with role menuitem
}

// A round button, ⋯ unless it brings its own icon, whose options drop down beside it. The browser
// closes them on Escape or a click elsewhere. An option that can't be picked stays, greyed, with
// the reason under its name.
export function Menu({ label, items, icon }: MenuProps) {
  return (
    <MenuShell label={label} icon={icon}>
      {(close) =>
        items.map((item) => (
          <button
            key={item.label}
            type="button"
            role="menuitem"
            disabled={item.unavailable !== undefined}
            onClick={() => {
              close()
              item.onSelect()
            }}
            class={[
              'flex w-full items-start gap-2.5 text-left disabled:text-content-muted',
              menuRowClass,
              item.danger ? 'text-danger' : '',
            ].join(' ')}
          >
            <span class="flex h-5 shrink-0 items-center opacity-80">{item.icon}</span>
            <span class="flex flex-col gap-0.5">
              {item.label}
              {item.unavailable && (
                <span class="text-xs text-content-muted">{item.unavailable}</span>
              )}
            </span>
          </button>
        ))
      }
    </MenuShell>
  )
}

// How long a mouse may be off both the button and the box of a menu it opened before the box
// closes, which is the time it has to cross from one to the other.
export const hoverCloseMilliseconds = 150

// The button and the box that drops down beside it, for a menu that draws its own rows. The arrow
// keys move between the rows, and opening focuses the first. One that opens on hover opens under a
// mouse that comes over its button, where a click then leaves it open, and closes once the mouse
// has left both the button and the box. A touch opens neither: it presses the button.
export function MenuShell({
  label,
  icon = <MoreIcon />,
  panelClass = 'min-w-48 [position-area:bottom_span-left]',
  opensOnHover = false,
  onToggle,
  children,
}: MenuShellProps) {
  const id = useId()
  const menu = useRef<HTMLDivElement>(null)
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined)
  const anchor = `--menu-${id.replace(/[^\w-]/g, '')}`

  useEffect(() => () => clearTimeout(leaving.current), [])

  function hovered(event: PointerEvent) {
    if (event.pointerType !== 'mouse') return

    clearTimeout(leaving.current)
    menu.current?.showPopover()
  }

  function stayed() {
    clearTimeout(leaving.current)
  }

  function left(event: PointerEvent) {
    if (event.pointerType !== 'mouse') return

    clearTimeout(leaving.current)
    leaving.current = setTimeout(() => menu.current?.hidePopover(), hoverCloseMilliseconds)
  }

  function enabledItems(): HTMLButtonElement[] {
    return [...(menu.current?.querySelectorAll<HTMLButtonElement>('button:enabled') ?? [])]
  }

  function toggled(event: Event) {
    const open = (event as ToggleEvent).newState === 'open'

    if (open) enabledItems()[0]?.focus()

    onToggle?.(open)
  }

  function moveFocus(event: KeyboardEvent) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return

    event.preventDefault()

    const enabled = enabledItems()
    const current = enabled.indexOf(document.activeElement as HTMLButtonElement)
    const step = event.key === 'ArrowDown' ? 1 : -1

    enabled[(current + step + enabled.length) % enabled.length]?.focus()
  }

  return (
    <>
      <button
        type="button"
        popovertarget={id}
        {...(opensOnHover
          ? { popovertargetaction: 'show', onPointerEnter: hovered, onPointerLeave: left }
          : { title: label })}
        aria-label={label}
        aria-haspopup="menu"
        style={`anchor-name: ${anchor}`}
        class={[
          'flex size-9 shrink-0 items-center justify-center rounded-full text-content-muted',
          'transition-colors hover:bg-content/8 hover:text-content',
        ].join(' ')}
      >
        {icon}
      </button>
      <div
        id={id}
        ref={menu}
        popover="auto"
        role="menu"
        aria-label={label}
        onToggle={toggled}
        onKeyDown={moveFocus}
        {...(opensOnHover ? { onPointerEnter: stayed, onPointerLeave: left } : {})}
        style={`position-anchor: ${anchor}`}
        class={[
          'afloat m-0 mt-1 rounded-group bg-popover/85 p-1.5 text-content',
          panelClass,
          'backdrop-blur-xl backdrop-saturate-150',
          '[inset:auto] [position-try-fallbacks:flip-block]',
          'origin-top-right transition-[opacity,scale] duration-150 ease-out',
          'motion-safe:starting:open:scale-95 motion-safe:starting:open:opacity-0',
        ].join(' ')}
      >
        {children(() => menu.current?.hidePopover())}
      </div>
    </>
  )
}
