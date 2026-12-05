import { computed, signal } from '@preact/signals'
import { OperationError } from '../../messaging/client'
import { errorMessage, followActiveWallet, perform, stalledInscriptionIds } from './app'

const noStalled: ReadonlySet<string> = new Set()

// The marks this page made itself. They hold at once, before the service worker has saved them, and
// until the page closes or Draw again clears them here, whatever a state read meanwhile says.
const pageMarks = signal<ReadonlySet<string>>(noStalled)

// Why saving the last mark, or clearing one, failed. The popup shows it above any screen.
export const markFailure = signal<string | null>(null)

// The SVGs that missed their draw's deadline: the active wallet's on this network, which come with
// the snapshot that lists them, and this page's own.
export const stalledInscriptions = computed<ReadonlySet<string>>(() => {
  const stored = stalledInscriptionIds.value
  const marks = pageMarks.value

  if ((!stored || stored.length === 0) && marks.size === 0) return noStalled
  if (!stored || stored.length === 0) return marks

  return new Set([...stored, ...marks])
})

export function markStalled(inscriptionId: string): Promise<void> {
  pageMarks.value = new Set([...pageMarks.value, inscriptionId])

  return save(inscriptionId, true)
}

export function clearStall(inscriptionId: string): Promise<void> {
  pageMarks.value = new Set([...pageMarks.value].filter((marked) => marked !== inscriptionId))

  return save(inscriptionId, false)
}

// A page saves a mark on its own, perhaps while another window switches wallets, so it reads the
// state again as it does when it comes back into focus.
async function save(inscriptionId: string, stalled: boolean): Promise<void> {
  markFailure.value = null

  try {
    await perform('inscription.setStalled', { inscriptionId, stalled })
    await followActiveWallet()
  } catch (error) {
    // A lock has brought the unlock screen back, and a switch of wallets Home: nothing more to say.
    if (error instanceof OperationError && error.code !== null) return

    markFailure.value = errorMessage(error)
  }
}
