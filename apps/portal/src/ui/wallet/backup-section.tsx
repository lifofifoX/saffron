import { Button, Notice } from '@saffron/ui'
import { useState } from 'preact/hooks'
import { waitingBackup } from '../../onchain/onchain-backup'
import { InfoRow } from '../components/info-row'
import { OnChainBackup } from '../components/onchain-backup'
import { WalletBackupFiles, WalletDevices } from '../components/wallet-export'
import { errorMessage } from '../error-message'
import { BuiltPanel } from './wallet-panels'
import type { WalletScope } from './wallet-scope'

type OnChainBackupProps = Parameters<typeof OnChainBackup>[0]

// Connecting and verifying the wallet on local signers (Saffron, Ledger).
export function DevicesSection({ scope }: { scope: WalletScope }) {
  const { secret, setup } = scope

  return (
    <BuiltPanel scope={scope}>
      {(wallet) => (
        <InfoRow label="Signers">
          <WalletDevices secret={secret} setup={setup} wallet={wallet} />
        </InfoRow>
      )}
    </BuiltPanel>
  )
}

// The ways to back up the wallet for recovery: files and on chain.
export function BackupSection({ scope }: { scope: WalletScope }) {
  const { setup } = scope

  return (
    <BuiltPanel scope={scope}>
      {(wallet) => (
        <div class="flex flex-col divide-y divide-line">
          <InfoRow label="Files">
            <WalletBackupFiles wallet={wallet} />
          </InfoRow>
          <InfoRow label="On chain">
            <AskedOnChainBackup wallet={wallet} network={setup.network} />
          </InfoRow>
        </div>
      )}
    </BuiltPanel>
  )
}

// Looking for the backup asks the relay's index for the tags of the wallet's keys together, and
// this page is also where a member copies the invite link or reads the policy. So it looks when
// the member asks, or when this browser has a backup under way, which it then finishes.
function AskedOnChainBackup({ wallet, network }: OnChainBackupProps) {
  const [start] = useState(() => backupStart(wallet.analysis.checksum))
  const [asked, setAsked] = useState(start.underWay)

  if (start.problem) return <Notice tone="danger">{start.problem}</Notice>
  if (asked) return <OnChainBackup wallet={wallet} network={network} />

  return (
    <div class="flex flex-wrap items-center justify-between gap-3">
      <p class="min-w-0 flex-1 text-xs leading-relaxed text-content-muted">
        Inscribe an encrypted copy on chain for recovery with any cosigner key. Lookup queries the
        portal's backup index.
      </p>
      <Button variant="secondary" size="small" onClick={() => setAsked(true)}>
        Look for a backup
      </Button>
    </div>
  )
}

// What this browser keeps of a backup under way is read as the row is first drawn, and a read that
// fails is the row's to show: thrown there, it would take the rest of the page with it.
function backupStart(checksum: string): { underWay: boolean; problem: string | null } {
  try {
    return { underWay: waitingBackup(checksum) !== null, problem: null }
  } catch (caught) {
    return { underWay: false, problem: errorMessage(caught) }
  }
}
