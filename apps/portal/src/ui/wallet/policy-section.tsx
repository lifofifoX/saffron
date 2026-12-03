import type { ChainTip } from '@saffron/core'
import { namedScript } from '@saffron/miniscript'
import { ScriptText, type SpendConditions, SpendPathList, spendConditionsOf } from '@saffron/ui'
import { DescriptorTools } from '../components/descriptor-tools'
import { InfoRow } from '../components/info-row'
import { PolicyProblem, usePolicyPreview } from '../components/policy-preview'
import { tipOf, type WalletScope } from './wallet-scope'

type Policy = {
  script: string
  keyNames: string[]
  paths: SpendConditions[]
  labelOf: (position: number) => string
  tip: ChainTip | null
}

// The wallet's miniscript and who can spend when. Until every key is in, both come from the
// policy with stand-in keys.
export function PolicySection({ scope }: { scope: WalletScope }) {
  const { setup, labels, build } = scope
  const wallet = build.kind === 'built' ? build.wallet : null
  const { shown: preview, retry } = usePolicyPreview(
    wallet ? null : { text: setup.text, context: setup.context, network: setup.network, labels },
  )
  const policy: Policy | null = wallet
    ? {
        script: namedScript(wallet.analysis, wallet.keyNames),
        keyNames: wallet.keyNames,
        paths: wallet.analysis.paths.map(spendConditionsOf),
        labelOf: (position) => wallet.keyNames[position] ?? '',
        tip: tipOf(scope, wallet),
      }
    : preview?.kind === 'ready'
      ? { ...preview.preview, keyNames: preview.preview.keys, tip: null }
      : null

  return (
    <div class="flex flex-col divide-y divide-line">
      <InfoRow label="Script">
        {preview?.kind === 'failed' && <PolicyProblem problem={preview} onRetry={retry} />}
        {policy && <ScriptText script={policy.script} keyNames={policy.keyNames} />}
        {wallet && <DescriptorTools analysis={wallet.analysis} />}
      </InfoRow>

      {policy && (
        <InfoRow label="Spend paths">
          <SpendPathList
            paths={policy.paths}
            labelOf={policy.labelOf}
            tip={policy.tip}
            titled={false}
          />
        </InfoRow>
      )}
    </div>
  )
}
