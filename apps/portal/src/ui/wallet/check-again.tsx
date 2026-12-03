import { RefreshIcon } from '@saffron/ui'
import { iconButtonClass } from '../components/icon-button-class'
import type { SpendingState } from './use-spending'

// Reads the wallet's coins and its proposals' statuses again, wherever a page shows them.
export function CheckAgain({ chain }: { chain: SpendingState }) {
  return (
    <button
      type="button"
      aria-label="Check again"
      title="Check again"
      disabled={chain.checking}
      class={iconButtonClass}
      onClick={chain.checkAgain}
    >
      <span class={chain.checking ? 'animate-spin' : ''}>
        <RefreshIcon size={16} />
      </span>
    </button>
  )
}
