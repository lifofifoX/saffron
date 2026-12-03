import type { ComponentChild, ComponentChildren } from 'preact'
import { useId } from 'preact/hooks'
import {
  segmentClass,
  segmentThumbClass,
  segmentThumbWidth,
  segmentTrackClass,
} from './segment-classes'

export type Tab<Value extends string> = {
  value: Value
  label: string
  count?: number // quiet tabular count beside the label
  accessibleNote?: string // screen-reader note appended to the tab's name
  icon?: ComponentChild
  mark?: ComponentChild // a dot that hangs after its name, which stays where it is
  disabled?: boolean
}

type TabsProps<Value extends string> = {
  label: string
  tabs: Tab<Value>[]
  selected: Value
  onSelect: (value: Value) => void
  bar?: ComponentChildren // sits directly under the tab strip inside barClass
  barClass?: string
  panelClass?: string
  children: ComponentChildren // the selected tab's panel
}

const tabKeySteps: Record<string, (position: number, count: number) => number> = {
  ArrowLeft: (position, count) => (position - 1 + count) % count,
  ArrowRight: (position, count) => (position + 1) % count,
  Home: () => 0,
  End: (_, count) => count - 1,
}

// A segmented switch whose raised thumb slides to the selected tab. Arrow keys, Home and End move
// between the tabs that can open and select the one they reach.
export function Tabs<Value extends string>({
  label,
  tabs,
  selected,
  onSelect,
  bar,
  barClass,
  panelClass = '',
  children,
}: TabsProps<Value>) {
  const id = useId()
  const tabId = (value: Value) => `${id}-tab-${value}`
  const panelId = `${id}-panel`

  function moveFocus(event: KeyboardEvent) {
    const open = tabs.filter((tab) => !tab.disabled)
    const step = tabKeySteps[event.key]
    const position = open.findIndex((tab) => tab.value === selected)
    const next = step ? open[step(position, open.length)] : undefined

    if (!next) return

    event.preventDefault()
    onSelect(next.value)
    document.getElementById(tabId(next.value))?.focus()
  }

  const position = tabs.findIndex((tab) => tab.value === selected)
  const tabList = (
    <div role="tablist" aria-label={label} onKeyDown={moveFocus} class={segmentTrackClass}>
      {position >= 0 && (
        <span
          aria-hidden="true"
          class={`${segmentThumbClass} transition-transform duration-200 ease-settle motion-reduce:transition-none`}
          style={{
            width: segmentThumbWidth(tabs.length),
            transform: `translateX(${position * 100}%)`,
          }}
        />
      )}
      {tabs.map((tab) => {
        const active = tab.value === selected

        return (
          <button
            key={tab.value}
            id={tabId(tab.value)}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={panelId}
            disabled={tab.disabled}
            tabIndex={active ? 0 : -1}
            onClick={() => onSelect(tab.value)}
            class={[
              `min-w-0 flex-1 ${tab.count !== undefined ? 'px-1.5 ' : ''}${segmentClass}`,
              'focus-visible:outline-offset-0 disabled:cursor-not-allowed disabled:opacity-40',
              active ? 'text-content' : 'text-content-muted enabled:hover:text-content',
            ].join(' ')}
          >
            {tab.icon}
            {tab.mark ? (
              <span class="relative">
                {tab.label}
                <span class="absolute top-1/2 left-full ml-1.5 -translate-y-1/2">{tab.mark}</span>
              </span>
            ) : tab.count !== undefined ? (
              <span class="flex min-w-0 items-baseline gap-1.5">
                <span class="truncate">{tab.label}</span>{' '}
                <span
                  class={`shrink-0 font-normal tabular-nums ${active ? 'text-content-muted' : 'text-content-faint'}`}
                >
                  {tab.count.toLocaleString('en-US')}
                </span>
              </span>
            ) : (
              tab.label
            )}
            {tab.accessibleNote && <span class="sr-only"> {tab.accessibleNote}</span>}
          </button>
        )
      })}
    </div>
  )

  const header =
    bar || barClass ? (
      <div class={barClass}>
        {tabList}
        {bar}
      </div>
    ) : (
      tabList
    )

  return (
    <>
      {header}
      <div role="tabpanel" id={panelId} aria-labelledby={tabId(selected)} class={panelClass}>
        {children}
      </div>
    </>
  )
}
