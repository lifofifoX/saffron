import { ChevronDownIcon, ClockIcon, menuRowClass, Spinner } from '@saffron/ui'
import { useEffect, useId, useRef, useState } from 'preact/hooks'

type RejectButtonProps = {
  disabled?: boolean
  loading?: boolean
  onReject: (pauseSite: boolean) => void
}

// A split secondary button: Reject turns the request away at once, and its menu also pauses the
// site for a minute.
export function RejectButton({ disabled = false, loading = false, onReject }: RejectButtonProps) {
  const id = useId()
  const menu = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const off = disabled || loading
  const anchor = `--reject-menu-${id.replace(/[^\w-]/g, '')}`

  useEffect(() => {
    if (off && open) menu.current?.hidePopover?.()
  }, [off, open])

  function toggled(event: Event) {
    const nowOpen = (event as ToggleEvent).newState === 'open'

    setOpen(nowOpen)
    if (nowOpen) menu.current?.querySelector<HTMLButtonElement>('button:enabled')?.focus()
  }

  return (
    <div class="min-w-0">
      <div
        style={`anchor-name: ${anchor}`}
        class={[
          'flex h-10 w-full items-stretch rounded-full border border-edge-strong text-content transition',
          off ? 'opacity-50' : 'hover:border-content-faint',
        ].join(' ')}
      >
        <button
          type="button"
          disabled={off}
          aria-busy={loading}
          onClick={() => onReject(false)}
          class={[
            'inline-flex flex-1 items-center justify-center gap-2 rounded-l-full px-3 text-sm font-semibold whitespace-nowrap transition',
            'not-disabled:hover:bg-content/8 not-disabled:active:bg-content/12 disabled:cursor-not-allowed',
          ].join(' ')}
        >
          {loading && <Spinner />}
          Reject
        </button>
        <button
          type="button"
          popovertarget={id}
          disabled={off}
          aria-label="More reject options"
          aria-haspopup="menu"
          aria-expanded={open}
          class={[
            'inline-flex w-9 shrink-0 items-center justify-center rounded-r-full border-l border-edge-strong pr-0.5 text-content-muted transition',
            'not-disabled:hover:bg-content/8 not-disabled:hover:text-content not-disabled:active:bg-content/12 disabled:cursor-not-allowed',
          ].join(' ')}
        >
          <span class={`inline-flex transition-transform ${open ? 'rotate-180' : ''}`}>
            <ChevronDownIcon size={14} />
          </span>
        </button>
      </div>
      <div
        id={id}
        ref={menu}
        popover="auto"
        role="menu"
        aria-label="More reject options"
        onToggle={toggled}
        style={`position-anchor: ${anchor}`}
        class={[
          'afloat m-0 mb-1.5 max-w-[calc(100vw-2rem)] rounded-group bg-popover/85 p-1.5 text-content',
          'backdrop-blur-xl backdrop-saturate-150',
          '[inset:auto] [min-width:anchor-size(width)] [position-area:top_span-right] [position-try-fallbacks:flip-block]',
          'origin-bottom-left transition-[opacity,scale] duration-150 ease-out',
          'motion-safe:starting:open:scale-95 motion-safe:starting:open:opacity-0',
        ].join(' ')}
      >
        <button
          type="button"
          role="menuitem"
          disabled={off}
          onClick={() => {
            menu.current?.hidePopover?.()
            onReject(true)
          }}
          class={['flex w-full items-start gap-2.5 text-left', menuRowClass].join(' ')}
        >
          <span class="flex h-5 shrink-0 items-center opacity-80">
            <ClockIcon size={16} />
          </span>
          <span>Reject, and pause this site for a minute</span>
        </button>
      </div>
    </div>
  )
}
