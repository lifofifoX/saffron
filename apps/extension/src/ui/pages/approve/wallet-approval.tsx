import { Button, Checkbox, ChoiceRow, downloadFile, groupClass, Notice } from '@saffron/ui'
import { useState } from 'preact/hooks'
import type { ApprovalView } from '../../../shared/approval-types'
import { backupFirstMessage } from '../../../shared/miniscript-backup'
import { WalletReviewSections } from '../../components/wallet-review'
import type { ApprovalActions } from './approval-app'
import { ApprovalLayout, Section } from './approval-layout'

type WalletView = Extract<ApprovalView, { kind: 'miniscript-wallet' }>

export function WalletApproval({ view, actions }: { view: WalletView; actions: ApprovalActions }) {
  const [walletId, setWalletId] = useState(view.parents[0]?.walletId ?? null)
  const [downloaded, setDownloaded] = useState(false)
  const [backupConfirmed, setBackupConfirmed] = useState(false)
  const parent = view.parents.find((candidate) => candidate.walletId === walletId) ?? null
  const backup = !view.existing ? view.backupDownload : null

  return (
    <ApprovalLayout
      origin={view.origin}
      title={view.existing ? "Keep this wallet's invite link and key names" : 'Add a wallet'}
      approveLabel={view.existing ? 'Keep link' : 'Add wallet'}
      walletId={parent?.walletId ?? null}
      problem={view.problem}
      actions={{
        ...actions,
        approve: (id, options) => actions.approve(id, { ...options, backupConfirmed }),
      }}
    >
      {view.existing ? (
        <p class="text-sm leading-relaxed text-content-muted">
          Saffron already has <span class="font-semibold text-content">{view.name}</span>. Keep this
          invite link to open it from the wallet's details and Send. Its keys take the names below.
        </p>
      ) : (
        <p class="text-sm leading-relaxed text-content-muted">
          This site asks Saffron to add <span class="font-semibold text-content">{view.name}</span>,
          a miniscript wallet
          {parent ? ` under ${parent.name}` : ''}.
        </p>
      )}
      {view.movesFrom && (
        <Notice tone="warning">
          Saffron will open this wallet at this portal instead of {view.movesFrom}.
        </Notice>
      )}
      {!view.existing && view.parents.length > 1 && (
        <Section label="Under recovery phrase">
          <ChoiceRow
            choices={view.parents.map((candidate) => ({
              value: candidate.walletId,
              label: candidate.name,
            }))}
            selected={walletId}
            onSelect={setWalletId}
          />
        </Section>
      )}
      <WalletReviewSections
        keys={view.keys}
        heldKeys={view.heldKeys}
        paths={view.paths}
        heldPaths={view.heldPaths}
        soloKeys={view.soloKeys}
        addresses={view.addresses}
        owner={parent && { name: parent.name, keys: parent.localKeys }}
        compareLabel="Check these match the portal and every cosigner"
      />
      {backup ? (
        <section
          class={`flex flex-col gap-2.5 p-3 ${groupClass}`}
          data-testid="approval-backup-box"
        >
          <p class="text-xs leading-relaxed text-content-muted">
            Save the encrypted backup file now so Receive works right away. You can also back it up
            later in Saffron.
          </p>
          <div>
            <Button
              size="small"
              variant="secondary"
              onClick={() => {
                downloadFile(backup, 'text/plain')
                setDownloaded(true)
              }}
            >
              Download backup
            </Button>
          </div>
          {downloaded && (
            <Checkbox
              label="I saved this backup file"
              checked={backupConfirmed}
              onCheckedChange={setBackupConfirmed}
            />
          )}
        </section>
      ) : (
        !view.existing && <Notice tone="info">{backupFirstMessage}</Notice>
      )}
    </ApprovalLayout>
  )
}
