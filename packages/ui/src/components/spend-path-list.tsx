import type { ChainTip } from '@saffron/core'
import type { SpendConditions } from '../format/spend-conditions'
import { spendPathRow } from '../format/spend-path-rows'
import { groupClass } from './group-classes'

type SpendPathListProps = {
  paths: SpendConditions[]
  labelOf: (key: number) => string
  tip: ChainTip | null // gives a wait for a block height its rough time
  titled?: boolean // false where the page labels the list itself
}

// How a spend path takes its columns from its list's grid, here and where the portal builds a
// policy, so who and when line up from one path to the next.
export const spendPathItemClass = 'col-span-full grid grid-cols-subgrid'

// The word between two spend paths: any one of them can spend.
export function SpendPathOr() {
  return (
    <span
      class="col-span-full justify-self-center py-1.5 text-xs font-medium text-content-muted"
      aria-hidden="true"
    >
      or
    </span>
  )
}

// Each spend path in a box of its own, with "or" centered between them: any one of them can spend.
// One grid runs through every box, so who and when line up as columns. A wait is in the accent
// colour, so a path that opens later stands apart from one that can spend any time.
export function SpendPathList({ paths, labelOf, tip, titled = true }: SpendPathListProps) {
  return (
    <div class="flex flex-col gap-2">
      {titled && <h3 class="text-xs font-medium text-content-muted">Spend paths</h3>}
      <ul class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-8">
        {paths.map((path, index) => {
          const row = spendPathRow(path, labelOf, tip)

          return (
            <li key={index} class={spendPathItemClass}>
              {index > 0 && <SpendPathOr />}
              <div
                class={`${spendPathItemClass} items-center px-3 py-2.5 ${groupClass}`}
                data-testid="spend-path"
              >
                <span class="text-sm font-medium">{row.who}</span>
                <span class="flex flex-col gap-0.5">
                  <span class={`text-sm ${row.when ? 'text-accent-strong' : 'text-content-muted'}`}>
                    {row.when ?? 'Any time'}
                  </span>
                  {row.estimate && <span class="text-xs text-content-muted">{row.estimate}</span>}
                </span>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
