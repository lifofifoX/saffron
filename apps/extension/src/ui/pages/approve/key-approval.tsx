import { KeyIcon, Select, ShieldIcon } from '@saffron/ui'
import { useState } from 'preact/hooks'
import type { ApprovalView } from '../../../shared/approval-types'
import type { ApprovalActions } from './approval-app'
import { ApprovalLayout } from './approval-layout'

type KeyView = Extract<ApprovalView, { kind: 'miniscript-key' }>

// Defaults to the active wallet's recovery phrase (ordered first by keyView), letting the user
// switch when Saffron holds several.
export function KeyApproval({ view, actions }: { view: KeyView; actions: ApprovalActions }) {
  const [walletId, setWalletId] = useState(view.seeds[0]?.walletId ?? null)
  const seed = view.seeds.find((candidate) => candidate.walletId === walletId) ?? null

  return (
    <ApprovalLayout
      origin={view.origin}
      originLabel={view.proof ? 'Portal' : 'Site'}
      title={view.proof ? 'Share and confirm key' : 'Share a key'}
      portalCard
      footerNote={
        view.proof
          ? 'Shares a public key and confirms you hold it. Moves no coins.'
          : "Shares a public key only. Can't spend coins by itself."
      }
      approveLabel={view.proof ? 'Share & confirm' : 'Share key'}
      walletId={seed?.walletId ?? null}
      problem={view.problem}
      actions={actions}
    >
      <div class="rounded-b-group border-x border-b border-edge bg-group px-4">
        <section class="border-t border-edge py-3">
          <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
            <h2 class="flex items-center gap-2 text-xs font-medium text-content-muted">
              <KeyIcon size={14} />
              Wallet
            </h2>
            <div class="min-w-0 max-w-full text-right text-sm font-medium [overflow-wrap:anywhere] [&_select]:max-w-full [&>span]:max-w-full">
              {seed && view.seeds.length > 1 ? (
                <Select
                  label="Wallet"
                  options={view.seeds.map((candidate) => ({
                    value: candidate.walletId,
                    label: candidate.name,
                  }))}
                  selected={seed.walletId}
                  onSelect={setWalletId}
                />
              ) : (
                (seed?.name ?? 'None')
              )}
            </div>
          </div>
          {seed && (
            <div class="mt-2.5 rounded-control border border-edge/70 sunk px-2.5 py-2">
              <p
                class="font-mono text-[11.5px] leading-relaxed break-all text-content-muted"
                data-testid="approval-key"
              >
                {seed.key}
              </p>
            </div>
          )}
          {view.hasLedger && (
            <p class="mt-2 text-xs text-content-muted">
              For a Ledger, use the {view.proof ? "portal's" : "site's"} Ledger option.
            </p>
          )}
        </section>
        {view.proof && (
          <section class="border-t border-edge py-3">
            <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <h2 class="flex items-center gap-2 text-xs font-medium text-content-muted">
                <ShieldIcon size={14} />
                Confirmation
              </h2>
              <span class="rounded-md bg-accent-soft px-1.5 py-0.5 text-[11px] font-medium text-accent-soft-content tabular-nums">
                Slot {view.proof.slot}
              </span>
            </div>
            <div class="mt-2 rounded-control border border-edge/70 sunk px-2.5 py-2">
              <p
                class="font-mono text-[11.5px] leading-relaxed break-all whitespace-pre-wrap text-content-muted"
                data-testid="approval-statement"
              >
                {view.proof.statement}
              </p>
            </div>
          </section>
        )}
      </div>
    </ApprovalLayout>
  )
}
