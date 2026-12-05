import { choiceClasses, Notice } from '@saffron/ui'
import { useEffect, useLayoutEffect, useState } from 'preact/hooks'
import {
  noSignablePathMessage,
  noSoloBumpMessage,
  noSoloPathMessage,
} from '../../../../shared/spend-path'
import type { CosignedPath, SpendOption } from '../../../../shared/wallet-types'
import {
  defaultPath,
  SpendPathChoices,
  type SpendPathRow,
} from '../../../components/spend-path-list'
import {
  describeCosignedSigners,
  describeCosigners,
  describePathSecrets,
  describePathWait,
} from '../../../format/spend-path'
import { errorMessage, perform, snapshotSyncedAt } from '../../../stores/app'

// Lists the paths this seed completes alone, or only the given ones, and reports the chosen one.
// When onSelectCosigned is passed (Send and Send inscription), the paths it signs with cosigners
// are listed and chosen too, and the screen hands its draft to the portal. Each carries the portal
// it continues in, which a refused handoff reads again: Saffron hands a payment only to the portal
// Send showed, and the wallet may open in another by now.
export function SpendPathPicker({
  preferred,
  only,
  cosigners = true,
  refusal = null,
  onSelect,
  onSelectCosigned,
}: {
  preferred: number | null
  only: number[] | null
  cosigners?: boolean // the portal can make this spend with cosigners
  refusal?: string | null // why the portal last took no payment
  onSelect: (option: SpendOption | null) => void
  onSelectCosigned?: (path: CosignedPath | null) => void
}) {
  const [options, setOptions] = useState<SpendOption[] | null>(null)
  const [cosigned, setCosigned] = useState<CosignedPath[]>([])
  const [signsNothing, setSignsNothing] = useState(false)
  const [pathIndex, setPathIndex] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const syncedAt = snapshotSyncedAt.value
  const listsCosigned = Boolean(onSelectCosigned)
  const selected = options?.find((option) => option.pathIndex === pathIndex) ?? null
  const selectedCosigned =
    selected === null ? (cosigned.find((path) => path.pathIndex === pathIndex) ?? null) : null

  // A newer read replaces one still on its way, whose answer, late, would bring back paths and
  // amounts the newer read took away.
  useLayoutEffect(() => {
    let current = true

    perform('send.spendOptions', { listsCosigned })
      .then((loaded) => {
        if (!current) return

        const found = (loaded?.options ?? []).filter(
          (option) => only === null || only.includes(option.pathIndex),
        )
        const foundCosigned = loaded?.cosigned ?? []

        setOptions(found)
        setCosigned(foundCosigned)
        setSignsNothing(loaded?.options.length === 0 && !loaded.cosigns)
        setError(null)
        setPathIndex((current) => {
          const allIndexes = [...found, ...foundCosigned].map((path) => path.pathIndex)

          if (current !== null && allIndexes.includes(current)) return current
          if (preferred !== null && allIndexes.includes(preferred)) return preferred

          const bestSolo = defaultPath(found.map(rowOf), ({ sats }) => BigInt(sats) > 0n)?.pathIndex

          if (bestSolo !== undefined) return bestSolo

          return foundCosigned[0]?.pathIndex ?? null
        })
      })
      // What a path can spend is as of its last read, so after one that failed no path stays
      // chosen: Send would keep its amounts, and keep handing it to the portal.
      .catch((caught) => {
        if (!current) return

        setOptions(null)
        setCosigned([])
        setError(errorMessage(caught))
      })

    return () => {
      current = false
    }
  }, [syncedAt, refusal])

  useEffect(() => {
    onSelect(selected)
    onSelectCosigned?.(selectedCosigned)
  }, [selected, selectedCosigned])

  if (error) return <Notice>{error}</Notice>
  if (!options) return null

  return (
    <fieldset class="flex flex-col gap-1.5">
      <legend class="mb-1.5 text-xs font-medium text-content-muted">Spend with</legend>
      {options.length === 0 && cosigned.length === 0 && (
        <Notice tone="info">
          {signsNothing ? noSignablePathMessage : cosigners ? noSoloPathMessage : noSoloBumpMessage}
        </Notice>
      )}
      {options.length + cosigned.length > 0 && (
        <SpendPathChoices
          rows={options.map(rowOf)}
          selected={selected?.pathIndex ?? null}
          onSelect={setPathIndex}
        >
          {cosigned.map((path) => (
            <button
              key={path.pathIndex}
              type="button"
              aria-pressed={selectedCosigned?.pathIndex === path.pathIndex}
              data-testid="cosigned-path"
              onClick={() => setPathIndex(path.pathIndex)}
              class={`${choiceClasses(selectedCosigned?.pathIndex === path.pathIndex)} grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-3 py-2 text-left`}
            >
              <span class="truncate text-[13px] font-medium text-content">
                {describeCosignedSigners(path)}
              </span>
              <span class="text-[11px] break-words text-content-muted" data-testid="cosigners">
                {describeCosigners(path)}
              </span>
              <PathSecrets path={path} />
              <span class="truncate text-[11px] text-content-muted">{describePathWait(path)}</span>
              <span class="col-start-2 row-span-3 row-start-1 text-[11px] font-medium text-accent-strong">
                Portal
              </span>
            </button>
          ))}
        </SpendPathChoices>
      )}
    </fieldset>
  )
}

// The portal asks for a path's secrets, so here two paths the same keys sign differ only in the
// locks those secrets open.
function PathSecrets({ path }: { path: CosignedPath }) {
  const secrets = describePathSecrets(path)

  if (!secrets) return null

  return (
    <span class="text-[11px] break-words text-content-muted" data-testid="path-secrets">
      {secrets}
    </span>
  )
}

function rowOf(option: SpendOption): SpendPathRow {
  return { pathIndex: option.pathIndex, summary: option, sats: option.ready, satsLabel: 'ready' }
}
