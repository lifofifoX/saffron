import {
  AddressText,
  Button,
  CheckIcon,
  CopyButton,
  ExplorerLink,
  groupClass,
  transactionUrl,
} from '@saffron/ui'
import { Screen } from '../../../components/screen'
import { appState } from '../../../stores/app'
import { resetTo } from '../../../stores/navigation'

// A send's last step: it is out. There is no way back into it, only Done, to Home, which syncs as
// it opens.
export function SentScreen({ txid, title }: { txid: string; title: string }) {
  const network = appState.value?.settings.network
  const explorerUrl = network ? transactionUrl(network, txid) : null

  return (
    <Screen
      title={title}
      walletHeader="minimal"
      showBack={false}
      footer={
        <Button fullWidth onClick={() => resetTo({ name: 'home' })}>
          Done
        </Button>
      }
    >
      <div class="flex items-center gap-3">
        <span class="flex size-10 shrink-0 items-center justify-center rounded-full bg-success/12 text-success">
          <CheckIcon size={20} />
        </span>
        <p class="text-sm leading-relaxed text-content-muted">
          The transaction is in the mempool and will confirm in the next blocks.
        </p>
      </div>
      <div class="flex flex-col gap-2">
        <span class="text-xs font-medium text-content-muted">Transaction ID</span>
        <p class={`px-3.5 py-3 ${groupClass}`}>
          <AddressText address={txid} testId="sent-txid" />
        </p>
        <div class="flex items-center gap-4">
          <CopyButton value={txid} label="Copy transaction ID" variant="secondary" size="small" />
          {explorerUrl && (
            <span class="text-xs text-content-muted">
              <ExplorerLink url={explorerUrl} testId="sent-explorer">
                mempool.space
              </ExplorerLink>
            </span>
          )}
        </div>
      </div>
    </Screen>
  )
}
