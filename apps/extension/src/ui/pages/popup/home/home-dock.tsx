import { ArrowDownIcon, ArrowUpIcon, Button } from '@saffron/ui'
import { footerClass } from '../../../components/screen'
import { activeWallet, snapshot } from '../../../stores/app'
import { navigate } from '../../../stores/navigation'

// Receive and Send stand side by side in Home's footer, under the lists, so they stay in reach
// however far the lists scroll. Home draws them last and keeps them before the lists in the
// keyboard's order.
// For a cosigned-only miniscript wallet, Send reads as Propose and opens the Send screen ready to
// hand off to the portal. A seed that signs none of the wallet's paths has nothing to propose, and
// Send says so.
export function HomeDock() {
  const policy = snapshot.value?.miniscriptPolicy
  const cosignedOnly =
    activeWallet.value?.kind === 'miniscript' && policy?.canSpendAlone === false && policy.cosigns

  return (
    <footer class={`order-last ${footerClass}`}>
      <nav aria-label="Move bitcoin" class="grid grid-cols-2 gap-2">
        <Button variant="secondary" onClick={() => navigate({ name: 'receive' })}>
          <ArrowDownIcon size={16} />
          Receive
        </Button>
        <Button onClick={() => navigate({ name: 'send' })}>
          <ArrowUpIcon size={16} />
          {cosignedOnly ? 'Propose' : 'Send'}
        </Button>
      </nav>
    </footer>
  )
}
