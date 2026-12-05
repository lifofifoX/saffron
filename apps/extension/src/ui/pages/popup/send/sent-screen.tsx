import {
  AddressText,
  Button,
  CheckIcon,
  CopyButton,
  ExplorerLink,
  groupClass,
  transactionUrl,
} from '@saffron/ui'
import { useLayoutEffect, useRef } from 'preact/hooks'
import { Screen } from '../../../components/screen'
import { appState, syncWallet } from '../../../stores/app'
import { resetTo } from '../../../stores/navigation'

// A send's last step: it is out. There is no way back into it, only Done, to Home. The wallet syncs
// as this opens, so Home most often opens on the send. Right after a broadcast one of several
// servers behind Esplora's name may not list it yet, and a sync begun before the send may not
// either, so a sync still under way at Done is followed by another, as Home's own follows one that
// has ended.
export function SentScreen({ txid, title }: { txid: string; title: string }) {
  const network = appState.value?.settings.network
  const explorerUrl = network ? transactionUrl(network, txid) : null
  const firstSync = useRef<Promise<void> | null>(null)

  useLayoutEffect(() => {
    firstSync.current = syncWallet()
  }, [])

  const done = () => {
    firstSync.current?.then(syncWallet)
    resetTo({ name: 'home' })
  }

  return (
    <Screen
      title={title}
      walletHeader="minimal"
      showBack={false}
      footer={
        <Button fullWidth onClick={done}>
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
