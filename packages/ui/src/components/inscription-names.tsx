import { inscriptionLabel, moreInscriptionsMessage } from '../format/inscriptions'
import { InscriptionIdText } from './address-text'

type InscriptionNamesProps = {
  inscriptions: readonly { id: string; number: number | null }[]
  count: number // every inscription there, shown or not
  testId?: string
}

// The inscriptions a review lists or moves, each so it can't be taken for another: its number as
// the gallery shows it, where it was read, and its ID in full. Someone else may have chosen them,
// and an inscription can be made whose ID starts as another's does. Not a list of its own: it sits
// inside the rows of one.
export function InscriptionNames({ inscriptions, count, testId }: InscriptionNamesProps) {
  const more = count - inscriptions.length

  return (
    <div class="flex flex-col gap-1.5" data-testid={testId}>
      {inscriptions.map((inscription) => (
        <div key={inscription.id} class="flex flex-col">
          <span class="text-xs font-medium">{inscriptionLabel(inscription)}</span>
          <InscriptionIdText id={inscription.id} />
        </div>
      ))}
      {more > 0 && <span class="text-xs">{moreInscriptionsMessage(more)}</span>}
    </div>
  )
}
