import type { SnapshotInscription } from '../../shared/wallet-types'
import { shortInscriptionLabel } from '../format/inscriptions'
import { navigate } from '../stores/navigation'
import { InscriptionMedia } from './inscription-media'

// Inscriptions as tiles, each opening its own screen. One on a payment address says so.
export function InscriptionGrid({
  inscriptions,
}: {
  inscriptions: readonly SnapshotInscription[]
}) {
  return (
    <ul
      class="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-x-2.5 gap-y-3"
      aria-label="Inscriptions"
    >
      {inscriptions.map((inscription) => (
        <li key={inscription.id}>
          <button
            type="button"
            onClick={() => navigate({ name: 'inscription', inscriptionId: inscription.id })}
            data-testid={`inscription-${inscription.id}`}
            class="group flex w-full flex-col gap-1.5 text-left"
          >
            <span class="block transition-opacity group-hover:opacity-85">
              <InscriptionMedia inscription={inscription} variant="thumbnail" />
            </span>
            <span class="flex items-baseline justify-between gap-1 text-[11px]">
              <span class="truncate font-medium tabular-nums">
                {shortInscriptionLabel(inscription)}
              </span>
              {!inscription.protected && (
                <span class="shrink-0 font-medium text-warning">Payment</span>
              )}
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}
