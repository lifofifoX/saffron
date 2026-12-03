import { maximumWalletNameLength } from '@saffron/miniscript/wallet-name'
import { Button, Notice, TextArea, TextInput } from '@saffron/ui'
import { useState } from 'preact/hooks'
import type { OperationMap } from '../../../messaging/operations'
import type { ImportReview } from '../../../shared/approval-types'
import type { BackupOnChain, WalletSummary } from '../../../shared/wallet-types'
import { Screen } from '../../components/screen'
import { WalletReviewSections } from '../../components/wallet-review'
import { errorMessage, perform, refreshAppState } from '../../stores/app'
import { resetTo } from '../../stores/navigation'

type Reviewing = {
  review: ImportReview
  adding: OperationMap['miniscript.add']['request']
}

export function MiniscriptImport({
  title,
  parent,
  onBack,
}: {
  title: 'Import a wallet' | 'Restore from chain'
  parent: WalletSummary
  onBack: () => void
}) {
  const restoring = title === 'Restore from chain'
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [found, setFound] = useState<OperationMap['miniscript.backupsOnChain']['response'] | null>(
    null,
  )
  const [reviewing, setReviewing] = useState<Reviewing | null>(null)

  async function findOnChain() {
    setBusy(true)
    setError(null)

    try {
      setFound(await perform('miniscript.backupsOnChain', { parentWalletId: parent.id }))
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setBusy(false)
    }
  }

  // Freeze the text, name and parent together. Only the wallet shown on Review can be added.
  async function review(backup: BackupOnChain | null) {
    const adding = {
      parentWalletId: parent.id,
      name: backup ? '' : name.trim(),
      text: backup ? backup.text : text,
    }
    setBusy(true)
    setError(null)

    try {
      const loaded = await perform('miniscript.review', {
        parentWalletId: parent.id,
        text: adding.text,
      })
      setReviewing({ review: loaded, adding })
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setBusy(false)
    }
  }

  async function add(adding: Reviewing['adding']) {
    setBusy(true)
    setError(null)

    try {
      await perform('miniscript.add', adding)
      await refreshAppState()
      resetTo({ name: 'home' })
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setBusy(false)
    }
  }

  if (reviewing) {
    // The service worker adds the wallet under the name typed, else under the review's.
    const addedName = reviewing.adding.name || reviewing.review.name

    return (
      <Screen
        title={restoring ? `Restore ${addedName}` : `Add ${addedName}`}
        showBack={false}
        error={error ?? reviewing.review.problem}
        footer={
          <div class="grid grid-cols-2 gap-2">
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setError(null)
                setReviewing(null)
              }}
            >
              Back
            </Button>
            <Button
              loading={busy}
              disabled={busy || reviewing.review.problem !== null}
              onClick={() => add(reviewing.adding)}
            >
              {restoring ? 'Restore wallet' : 'Add wallet'}
            </Button>
          </div>
        }
      >
        <Notice tone="warning">
          {restoring
            ? "Anyone who knows one of its keys can put a backup on chain under your wallet's name."
            : 'Whoever wrote this descriptor or backup chose its keys and paths.'}{' '}
          It is your wallet only if both addresses below match your cosigners' wallets.
        </Notice>
        <WalletReviewSections
          keys={reviewing.review.keys}
          heldKeys={reviewing.review.heldKeys}
          paths={reviewing.review.paths}
          heldPaths={reviewing.review.heldPaths}
          soloKeys={reviewing.review.soloKeys}
          addresses={reviewing.review.addresses}
          owner={{ name: parent.name, keys: reviewing.review.ownKeys }}
          compareLabel="Check these match your cosigners' wallets"
        />
      </Screen>
    )
  }

  return (
    <Screen
      key={title}
      title={title}
      onBack={onBack}
      error={error}
      footer={
        restoring ? (
          found === null && (
            <Button fullWidth loading={busy} onClick={findOnChain}>
              Find backups on chain
            </Button>
          )
        ) : (
          <Button
            fullWidth
            loading={busy}
            disabled={text.trim() === ''}
            onClick={() => review(null)}
          >
            Review
          </Button>
        )
      }
    >
      <p class="text-xs text-content-muted">
        Recovery phrase · <strong class="font-medium text-content break-all">{parent.name}</strong>
      </p>
      {restoring ? (
        <>
          {found === null && (
            <p class="text-sm text-content-muted">
              Search your default portal’s index for on-chain backups this recovery phrase can open.
            </p>
          )}
          {found?.backups.length === 0 && (
            <p class="text-sm text-content-muted" data-testid="no-backups-found">
              None at {found.portal}, the default portal, that {parent.name}'s keys open.
            </p>
          )}
          {found?.backups.map((backup) => (
            <Button
              key={backup.inscriptionId}
              variant="secondary"
              disabled={busy}
              onClick={() => review(backup)}
            >
              <span class="min-w-0 truncate" title={backup.name}>
                Restore {backup.name}
              </span>
            </Button>
          ))}
        </>
      ) : (
        <>
          <TextArea
            label="Descriptor or backup file"
            value={text}
            rows={4}
            autoFocus
            placeholder="tr(…) or wsh(…), or the contents of a Saffron backup file"
            onValueChange={setText}
          />
          <TextInput
            label="Wallet name"
            value={name}
            placeholder="Optional"
            maxLength={maximumWalletNameLength}
            onValueChange={setName}
          />
        </>
      )}
    </Screen>
  )
}
