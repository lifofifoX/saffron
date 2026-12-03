import type { ComponentChildren } from 'preact'

export type CoinGroup<Group extends string> = {
  value: Group
  label: string
  dot: string // its dot's colour
  count: number
}

type CoinListBarProps<Group extends string> = {
  groups: readonly CoinGroup<Group>[] | null // null where every coin lists together
  selected: Group
  count: number // every coin, shown where they list together
  onSelect: (group: Group) => void
  trailing?: ComponentChildren // at the bar's right end: the list's order
}

// A group's name keeps the width it has set heavy, as the one that shows is: an unseen copy of
// it, set heavy, holds that width, so the names beside it stay put when it shows.
const heavyWidthClass = [
  'flex flex-col items-center',
  'after:invisible after:h-0 after:overflow-hidden after:font-semibold',
  'after:content-[attr(data-label)]',
].join(' ')

// Which group's coins show, with how many each holds. A group is a word: the one that shows is
// brighter and heavier with nothing around it, so a filter never reads as a button or a choice.
export function CoinListBar<Group extends string>({
  groups,
  selected,
  count,
  onSelect,
  trailing,
}: CoinListBarProps<Group>) {
  return (
    <div class="flex min-h-9 items-center justify-between gap-2">
      {groups ? (
        <fieldset class="flex flex-wrap gap-4.5" aria-label="Coins to show">
          {groups.map((group) => {
            const shown = group.value === selected

            return (
              <button
                key={group.value}
                type="button"
                aria-pressed={shown}
                onClick={() => onSelect(group.value)}
                class={[
                  'flex h-8 items-center gap-1.5 text-[13px] transition-colors',
                  shown
                    ? 'font-semibold text-content'
                    : 'font-medium text-content-muted hover:text-content',
                ].join(' ')}
              >
                <span class={`size-1.5 rounded-full ${group.dot}`} aria-hidden="true" />
                <span data-label={group.label} class={heavyWidthClass}>
                  {group.label}
                </span>{' '}
                <span
                  class={`font-normal tabular-nums ${shown ? 'text-content-muted' : 'text-content-faint'}`}
                >
                  {group.count.toLocaleString('en-US')}
                </span>
              </button>
            )
          })}
        </fieldset>
      ) : (
        <span class="text-xs text-content-muted">
          {count.toLocaleString('en-US')} {count === 1 ? 'coin' : 'coins'}
        </span>
      )}
      {trailing}
    </div>
  )
}
