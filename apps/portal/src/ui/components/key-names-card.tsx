import { keyNameProblem, maximumKeyNameLength } from '@saffron/miniscript'
import { Button, groupClass, Notice, TextInput } from '@saffron/ui'
import { useState } from 'preact/hooks'
import { cardDismissed, dismissCard } from '../../events/dismissed-cards'
import type { NameEvent, SlotKey } from '../../events/wallet-events'
import { errorMessage } from '../error-message'
import { keyTail } from './key-slot'

type KeyNamesCardProps = {
  slots: (SlotKey | null)[]
  names: string[]
  labels: string[]
  memberSlots: number[]
  me: string
  post: (event: NameEvent) => Promise<void>
}

type Naming = { slot: number; name: string }

// Asks a member to name the keys nobody named, so every member reads Alice rather than Key A. The
// names are checked together before any is posted, so a mistake doesn't leave half of them in.
export function KeyNamesCard({ slots, names, labels, memberSlots, me, post }: KeyNamesCardProps) {
  const [typed, setTyped] = useState<Record<number, string>>({})
  const [dismissed, setDismissed] = useState(() => cardDismissed('naming', me))
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const unnamed = names.flatMap((name, slot) => (name === '' ? [slot] : []))

  if (dismissed || unnamed.length === 0) return null

  const namings = unnamed.flatMap((slot) => {
    const name = typed[slot]?.trim() ?? ''

    return name ? [{ slot, name }] : []
  })

  async function save(event: Event) {
    event.preventDefault()
    setError(null)

    const problem = namingProblem(names, namings)

    if (problem) {
      setError(problem)
      return
    }

    setWorking(true)

    try {
      for (const naming of namings) await post({ kind: 'name', ...naming })

      setTyped({})
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setWorking(false)
    }
  }

  function notNow() {
    dismissCard('naming', me)
    setDismissed(true)
  }

  return (
    <form
      class={`flex flex-col gap-3.5 px-5 py-4 ${groupClass}`}
      data-testid="key-names"
      onSubmit={save}
    >
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <h2 class="text-[13.5px] font-semibold">Name unnamed keys</h2>
        <span class="text-xs text-content-muted">Shared with all cosigners</span>
      </div>
      <div class="grid gap-3 sm:grid-cols-2">
        {unnamed.map((slot) => {
          const key = slots[slot]?.key

          return (
            <TextInput
              key={slot}
              label={`${labels[slot] ?? ''}${memberSlots.includes(slot) ? ' (yours)' : ''}`}
              value={typed[slot] ?? ''}
              placeholder="Alice, Cold, Bank…"
              hint={key ? `Ends ${key.slice(-keyTail)}` : 'No key yet'}
              maxLength={maximumKeyNameLength}
              disabled={working}
              onValueChange={(value) => setTyped({ ...typed, [slot]: value })}
            />
          )
        })}
      </div>
      {error && <Notice>{error}</Notice>}
      <div class="flex gap-2">
        <Button type="submit" size="small" loading={working} disabled={namings.length === 0}>
          Save names
        </Button>
        <Button size="small" variant="ghost" disabled={working} onClick={notNow}>
          Not now
        </Button>
      </div>
    </form>
  )
}

function namingProblem(names: readonly string[], namings: readonly Naming[]): string | null {
  const named = [...names]

  for (const { slot, name } of namings) {
    const problem = keyNameProblem(named, slot, name)

    if (problem) return problem

    named[slot] = name
  }

  return null
}
