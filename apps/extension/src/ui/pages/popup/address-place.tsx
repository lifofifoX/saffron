import { ChevronDownIcon, openerClass } from '@saffron/ui'
import type { ComponentChildren, Ref } from 'preact'

type AddressPlaceProps = {
  place: number // where the shown address stands among the lane's, from 1
  count: number | null // omitted when an address's index and its place in the list can differ
  title: string // the page it opens
  testId: string
  button: Ref<HTMLButtonElement>
  onOpen: () => void
  children?: ComponentChildren // what tells the shown one apart, such as its badge
}

// What stands under an address on Receive: it names the one shown and opens the page of them.
export function AddressPlace({
  place,
  count,
  title,
  testId,
  button,
  onOpen,
  children,
}: AddressPlaceProps) {
  return (
    <button
      type="button"
      ref={button}
      onClick={onOpen}
      title={title}
      class={openerClass}
      data-testid={testId}
    >
      <span class="text-sm font-medium">
        Address {place}
        {count !== null && <span class="font-normal text-content-muted"> of {count}</span>}
      </span>
      {children}
      <span class="text-content-muted">
        <ChevronDownIcon />
      </span>
    </button>
  )
}
