import { ArrowUpRightIcon, Badge, Button, CopyButton, groupClass, Notice } from '@saffron/ui'
import { useLayoutEffect, useState } from 'preact/hooks'
import { sharesFirstNote } from '../../../../shared/portal-sharing'
import type { PortalOpener } from '../../../hooks/portal-opener'
import { errorMessage, perform } from '../../../stores/app'

const shownIdLength = 12

export type OnChainBackupState =
  | { status: 'loading' }
  | { status: 'found'; inscriptionId: string }
  | { status: 'none' }
  | { status: 'error'; message: string }

export function useBackupOnChain(walletId: string): OnChainBackupState {
  const [state, setState] = useState<OnChainBackupState>({ status: 'loading' })

  useLayoutEffect(() => {
    let current = true
    setState({ status: 'loading' })

    perform('wallet.backupOnChain', { walletId }).then(
      (answer) => {
        if (!current) return

        setState(
          answer.inscriptionId
            ? { status: 'found', inscriptionId: answer.inscriptionId }
            : { status: 'none' },
        )
      },
      (caught: unknown) => {
        if (current) setState({ status: 'error', message: errorMessage(caught) })
      },
    )

    return () => {
      current = false
    }
  }, [walletId])

  return state
}

// Short status line for the Backup row on wallet details.
export function describeBackupOnChain(state: OnChainBackupState): string {
  if (state.status === 'loading') return 'Checking on chain…'
  if (state.status === 'found') return `Inscribed (${state.inscriptionId.slice(0, shownIdLength)}…)`
  if (state.status === 'error') return 'On-chain check failed'

  return 'Not inscribed on chain'
}

type BackupOnChainProps = {
  state: OnChainBackupState
  portal: PortalOpener
  linked: boolean // whether the wallet is at a portal already
}

// Whether the wallet's backup is inscribed for good. The portal inscribes it, from the wallet's
// Vault tab, and a wallet that isn't at a portal yet is shared with it on the way there.
export function BackupOnChain({ state, portal, linked }: BackupOnChainProps) {
  return (
    <section class={`flex flex-col gap-2.5 p-3 ${groupClass}`}>
      <div class="flex items-center justify-between gap-2">
        <h3 class="text-sm font-semibold">On chain</h3>
        {state.status === 'found' && <Badge tone="success">Inscribed</Badge>}
        {state.status === 'none' && <Badge tone="neutral">Not yet</Badge>}
      </div>

      {state.status === 'loading' && (
        <p class="text-xs text-content-muted">Looking for the backup on chain…</p>
      )}

      {state.status === 'error' && <Notice>{state.message}</Notice>}

      {state.status === 'found' && (
        <>
          <p class="text-xs leading-relaxed text-content-muted" data-testid="backup-on-chain">
            Inscribed in{' '}
            <span class="font-mono text-content">
              {state.inscriptionId.slice(0, shownIdLength)}…
            </span>
            , where each cosigner's key alone finds and opens it through this wallet's portal.
          </p>
          <div>
            <CopyButton
              size="small"
              variant="secondary"
              value={state.inscriptionId}
              label="Copy inscription ID"
            />
          </div>
        </>
      )}

      {state.status === 'none' && (
        <>
          <p class="text-xs leading-relaxed text-content-muted" data-testid="backup-on-chain-hint">
            The portal inscribes it on chain, from the wallet's Vault tab.
            {!linked && ` ${sharesFirstNote}`}
          </p>
          {portal.error && <Notice>{portal.error}</Notice>}
          <div>
            <Button
              size="small"
              variant="secondary"
              loading={portal.opening}
              onClick={() => portal.open()}
            >
              Back up on chain
              <ArrowUpRightIcon size={13} />
            </Button>
          </div>
        </>
      )}
    </section>
  )
}
