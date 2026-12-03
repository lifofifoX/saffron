import { Button, Notice } from '@saffron/ui'
import type { ComponentChildren } from 'preact'
import { openedLockWarning } from '../../setup/chain-checks'
import type { BuiltWallet } from '../../setup/wallet-setup'
import type { Spending } from '../../spend/spending'
import { tipOf, type WalletScope } from './wallet-scope'

type BuiltPanelProps = { scope: WalletScope; children: (wallet: BuiltWallet) => ComponentChildren }

export function BuiltPanel({ scope, children }: BuiltPanelProps) {
  const { build, retryBuild } = scope

  if (build.kind === 'built') return <>{children(build.wallet)}</>
  if (build.kind !== 'failed') return <Loading />

  return (
    <div class="flex flex-col items-start gap-3">
      <Notice>This wallet can't be built: {build.message}</Notice>
      <Button variant="secondary" onClick={retryBuild}>
        Try again
      </Button>
    </div>
  )
}

type ChainPanelProps = {
  scope: WalletScope
  children: (wallet: BuiltWallet, spending: Spending) => ComponentChildren
}

// Once the wallet is built and read.
export function ChainPanel({ scope, children }: ChainPanelProps) {
  const { spending, error } = scope.chain

  return (
    <BuiltPanel scope={scope}>
      {(wallet) => {
        if (spending) return children(wallet, spending)
        if (error) return <ReadProblem scope={scope} />

        return <Loading />
      }}
    </BuiltPanel>
  )
}

// Why the page's last read of the wallet's coins failed, and nothing after one that worked.
export function ReadProblem({ scope }: { scope: WalletScope }) {
  const { error } = scope.chain

  if (!error) return null

  return <Notice>Couldn't read this wallet: {error}</Notice>
}

// A block or date a path waits for has passed, as of the page's last read of the chain.
export function OpenedLockNotice({ scope, wallet }: { scope: WalletScope; wallet: BuiltWallet }) {
  const warning = openedLockWarning(wallet.analysis, tipOf(scope, wallet))

  if (!warning) return null

  return <Notice tone="warning">{warning}</Notice>
}

export function Loading() {
  return <p class="text-sm text-content-muted">Loading…</p>
}
