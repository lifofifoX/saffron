import {
  Button,
  CheckIcon,
  ChevronDownIcon,
  groupClass,
  openerClass,
  scriptTypeNames,
} from '@saffron/ui'
import type { ComponentChildren } from 'preact'
import { useState } from 'preact/hooks'
import { keyCheckHint, useKeyCheck } from '../components/key-check'
import { QuorumTag } from '../components/keywords'
import { WalletAddresses } from '../components/wallet-addresses'
import { hasWalletDevices, WalletBackupFiles, WalletDevices } from '../components/wallet-export'
import { InviteLink, KeySlots, openSlotsHint } from './keys-section'
import { PolicySection } from './policy-section'
import { BuiltPanel, OpenedLockNotice, ReadProblem } from './wallet-panels'
import type { WalletScope } from './wallet-scope'

type SetupFlowProps = {
  scope: WalletScope
  complete: boolean
  onFinish: () => void
}

type StepState = 'done' | 'current' | 'upcoming'

// Guided 3-step setup with a horizontal progress summary above the steps: collect keys, check
// keys and first addresses, and save a backup.
export function SetupFlow({ scope, complete, onFinish }: SetupFlowProps) {
  const { secret, setup, log, build } = scope
  const { slots } = log.state
  const filledCount = slots.filter(Boolean).length
  const unbuilt = complete && build.kind === 'failed'
  const [policyOpened, setPolicyOpened] = useState(false)
  // Every key is in and they build no wallet: what was collected stays in sight beside the
  // reason, the policy opened, since the key or the policy at fault is among it.
  const showPolicy = policyOpened || unbuilt
  const keyCheck = useKeyCheck(log.me)
  const isMultiKey = slots.length > 1
  const needsKeyCheck = isMultiKey && !keyCheck.done
  const ready = complete && !unbuilt
  const wallet = ready && build.kind === 'built' ? build.wallet : null
  const currentStep = !ready ? 1 : needsKeyCheck ? 2 : 3

  const stepStates: [StepState, StepState, StepState] = [
    ready ? 'done' : 'current',
    !ready ? 'upcoming' : needsKeyCheck ? 'current' : 'done',
    wallet ? 'current' : 'upcoming',
  ]

  return (
    <div class="flex flex-col gap-6" data-testid="setup-flow">
      <div
        aria-hidden="true"
        class={`grid grid-cols-3 divide-x divide-line overflow-hidden ${groupClass}`}
      >
        <ProgressCell
          number={1}
          label="Keys"
          detail={`${filledCount}/${slots.length}`}
          state={stepStates[0]}
        />
        <ProgressCell
          number={2}
          label={isMultiKey ? 'Verify' : 'Addresses'}
          state={stepStates[1]}
        />
        <ProgressCell number={3} label="Backup" state={stepStates[2]} />
      </div>

      {unbuilt && (
        <div data-testid="setup-build-failed">
          <BuiltPanel scope={scope}>{() => null}</BuiltPanel>
        </div>
      )}

      <ol class="flex flex-col gap-5">
        <Step
          number={1}
          title="Keys"
          state={stepStates[0]}
          current={currentStep === 1}
          note={`${filledCount} of ${slots.length}`}
        >
          <InviteLink secret={secret} />
          <KeySlots scope={scope} />
          {!complete && <p class="text-xs text-content-muted">{openSlotsHint}</p>}
          {unbuilt ? (
            <h3 class="flex items-center gap-2 text-[13.5px] font-medium text-content-muted">
              Policy <QuorumTag>{scriptTypeNames[setup.context]}</QuorumTag>
            </h3>
          ) : (
            <button
              type="button"
              aria-expanded={showPolicy}
              data-testid="toggle-setup-policy"
              onClick={() => setPolicyOpened(!policyOpened)}
              class={`-ml-2 self-start text-[13.5px] font-medium text-content-muted ${openerClass}`}
            >
              <span>Policy</span>
              <QuorumTag>{scriptTypeNames[setup.context]}</QuorumTag>
              <span class={`transition-transform ${showPolicy ? 'rotate-180' : ''}`}>
                <ChevronDownIcon size={14} />
              </span>
            </button>
          )}
          {showPolicy && (
            <div data-testid="setup-policy">
              <PolicySection scope={scope} />
            </div>
          )}
        </Step>

        <Step
          number={2}
          title={isMultiKey ? 'Verify first addresses' : 'First addresses'}
          state={stepStates[1]}
          current={currentStep === 2}
          testId={wallet ? 'setup-verify-save' : undefined}
        >
          {ready && (
            <BuiltPanel scope={scope}>
              {(built) => (
                <>
                  {needsKeyCheck && (
                    <div
                      class="flex flex-wrap items-center justify-between gap-3 rounded-control border border-warning/35 bg-warning/8 px-3.5 py-3"
                      data-testid="check-keys"
                    >
                      <p class="min-w-0 flex-1 text-[13px] text-content-muted">{keyCheckHint}</p>
                      <Button size="small" variant="secondary" onClick={keyCheck.finish}>
                        Done
                      </Button>
                    </div>
                  )}
                  <ReadProblem scope={scope} />
                  <OpenedLockNotice scope={scope} wallet={built} />
                  <WalletAddresses addresses={built.addresses} />
                </>
              )}
            </BuiltPanel>
          )}
        </Step>

        <Step number={3} title="Save a backup" state={stepStates[2]} current={currentStep === 3}>
          {wallet && (
            <div class="flex flex-col gap-4">
              <WalletBackupFiles wallet={wallet} />
              {hasWalletDevices() && (
                <div class="border-t border-line pt-4">
                  <WalletDevices secret={secret} setup={setup} wallet={wallet} />
                </div>
              )}
            </div>
          )}
        </Step>
      </ol>

      {wallet && (
        <div class="flex justify-end">
          <Button onClick={onFinish}>Continue to wallet</Button>
        </div>
      )}
    </div>
  )
}

function ProgressCell({
  number,
  label,
  detail,
  state,
}: {
  number: number
  label: string
  detail?: string
  state: StepState
}) {
  return (
    <div
      class={[
        'flex items-center gap-2 px-3.5 py-2.5 text-[12.5px]',
        state === 'current' ? 'bg-sub-band font-semibold text-content' : 'text-content-muted',
      ].join(' ')}
    >
      <span
        class={`flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums ${pipClasses[state]}`}
      >
        {state === 'done' ? <CheckIcon size={11} /> : number}
      </span>
      <span class="truncate">{label}</span>
      {detail && <span class="ml-auto font-mono text-[11px] text-content-faint">{detail}</span>}
    </div>
  )
}

const pipClasses: Record<StepState, string> = {
  done: 'bg-success/15 text-success',
  current: 'bg-accent text-accent-content',
  upcoming: 'border border-edge-strong text-content-faint',
}

type StepProps = {
  number: number
  title: string
  state: StepState
  current: boolean // the one step to do next, though a later one may be open beside it
  note?: string
  testId?: string | undefined
  children?: ComponentChildren
}

function Step({ number, title, state, current, note, testId, children }: StepProps) {
  return (
    <li
      aria-current={current ? 'step' : undefined}
      data-testid={testId}
      class={`flex flex-col gap-4 px-5 py-4 ${groupClass}`}
    >
      <div class="flex items-center justify-between gap-3">
        <div class="flex min-w-0 items-center gap-2.5">
          <span
            class={`flex size-6 shrink-0 items-center justify-center rounded-full text-[11.5px] font-semibold tabular-nums ${pipClasses[state]}`}
            aria-hidden="true"
          >
            {state === 'done' ? <CheckIcon size={12} /> : number}
          </span>
          <h2
            class={`text-[14.5px] font-semibold ${state === 'upcoming' ? 'text-content-muted' : ''}`}
          >
            {title}
          </h2>
        </div>
        {note && <span class="font-mono text-[12px] text-content-muted tabular-nums">{note}</span>}
      </div>
      {children}
    </li>
  )
}
