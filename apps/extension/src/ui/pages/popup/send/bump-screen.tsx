import { Button } from '@saffron/ui'
import { useState } from 'preact/hooks'
import type { SpendOption, StuckBump } from '../../../../shared/wallet-types'
import { FeePicker } from '../../../components/fee-picker'
import { Screen } from '../../../components/screen'
import { useSecrets } from '../../../components/secret-fields'
import { SyncErrorCard } from '../../../components/sync-error-card'
import { bumpDescription, bumpTitles, stuckFeeRate } from '../../../format/fee-bump'
import { usePeriodicSync } from '../../../hooks/periodic-sync'
import { activeWallet, errorMessage, perform, snapshot, syncError } from '../../../stores/app'
import { currentScreen, navigateFrom } from '../../../stores/navigation'
import { SpendPathPicker } from './spend-path-picker'

const operations = {
  'speed-up': 'send.prepareSpeedUp',
  cancel: 'send.prepareCancel',
  child: 'send.prepareChild',
} as const

export function BumpScreen({ kind, txid }: { kind: StuckBump; txid: string }) {
  const [feeRate, setFeeRate] = useState<number | null>(null)
  const [spendOption, setSpendOption] = useState<SpendOption | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [preparing, setPreparing] = useState(false)
  const secrets = useSecrets(spendOption)
  const hasPaths = activeWallet.value?.kind === 'miniscript'
  const ready = feeRate !== null && (!hasPaths || spendOption !== null) && secrets.complete
  const title = bumpTitles[kind]
  const bump = snapshot.value?.activity.find((entry) => entry.txid === txid)?.bump ?? null

  usePeriodicSync('sending')

  async function review(event: Event) {
    event.preventDefault()

    if (!ready || feeRate === null) return

    const origin = currentScreen.value

    setPreparing(true)
    setProblem(null)

    try {
      const preview = await perform(operations[kind], {
        txid,
        feeRate,
        pathIndex: spendOption?.pathIndex ?? null,
        preimages: secrets.preimages,
      })

      navigateFrom(origin, { name: 'review', preview })
    } catch (caught) {
      setProblem(errorMessage(caught))
    } finally {
      setPreparing(false)
    }
  }

  if (syncError.value) {
    return (
      <Screen title={title} walletHeader="full">
        <SyncErrorCard />
      </Screen>
    )
  }

  return (
    <form class="contents" onSubmit={review}>
      <Screen
        title={title}
        walletHeader="full"
        error={problem}
        footer={
          <Button type="submit" fullWidth loading={preparing} disabled={!ready}>
            Review
          </Button>
        }
      >
        <p class="text-sm leading-relaxed text-content-muted">
          {bumpDescription(kind, activeWallet.value?.layout)}
        </p>
        {bump && (
          <p class="text-sm" data-testid="bump-stuck-rate">
            Now it pays {stuckFeeRate(bump)}.
          </p>
        )}
        {hasPaths && (
          <SpendPathPicker
            preferred={null}
            only={null}
            cosigners={false}
            onSelect={setSpendOption}
          />
        )}
        {secrets.fields}
        <FeePicker onRateChange={setFeeRate} />
      </Screen>
    </form>
  )
}
