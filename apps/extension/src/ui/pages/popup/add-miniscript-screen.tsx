import {
  ArrowUpIcon,
  Button,
  ChevronRightIcon,
  CopyButton,
  groupClass,
  groupRowClass,
  KeyIcon,
  LinkIcon,
  Notice,
  PlusIcon,
  RefreshIcon,
  Select,
  Spinner,
  TextInput,
  UploadIcon,
  useFocusOnMount,
} from '@saffron/ui'
import { useEffect, useId, useState } from 'preact/hooks'
import type { WalletSummary } from '../../../shared/wallet-types'
import { Screen } from '../../components/screen'
import { appState, errorMessage, perform } from '../../stores/app'
import { MiniscriptImport } from './miniscript-import'
import { SettingsSection } from './settings-section'

const actions = {
  'Create wallet': { icon: PlusIcon, detail: 'Build a vault or multisig in a new tab' },
  'Join with invite': { icon: LinkIcon, detail: 'Open a cosigner’s portal link' },
  'Restore from chain': { icon: RefreshIcon, detail: 'Find a wallet backup' },
  'Import a wallet': { icon: UploadIcon, detail: 'Use a descriptor or backup' },
  'Share a public key': { icon: KeyIcon, detail: 'Give a key to a cosigner' },
}

type Task = Exclude<keyof typeof actions, 'Create wallet'>
const missingPhrase = 'No such recovery phrase'

function ActionRow({
  title,
  onClick,
  loading = false,
  focus = false,
}: {
  title: keyof typeof actions
  onClick: () => void
  loading?: boolean
  focus?: boolean
}) {
  const { icon: Icon, detail } = actions[title]
  const creating = title === 'Create wallet'
  const descriptionId = useId()
  const button = useFocusOnMount<HTMLButtonElement>(focus)

  return (
    <li>
      <button
        ref={button}
        type="button"
        aria-label={title}
        aria-describedby={descriptionId}
        aria-busy={loading || undefined}
        disabled={loading}
        onClick={onClick}
        class={`flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left disabled:opacity-60 ${groupRowClass}`}
      >
        <span
          aria-hidden="true"
          class={`flex size-9 shrink-0 items-center justify-center rounded-control ${creating ? 'bg-accent text-accent-content' : 'bg-surface-raised text-content-muted'}`}
        >
          <Icon />
        </span>
        <span class="min-w-0 flex-1">
          <span class="block text-sm font-medium">{title}</span>
          <span id={descriptionId} class="block text-xs text-content-muted">
            {detail}
          </span>
        </span>
        <span class="shrink-0 text-content-muted">
          {loading ? (
            <Spinner />
          ) : creating ? (
            <span class="block rotate-45">
              <ArrowUpIcon size={14} />
            </span>
          ) : (
            <ChevronRightIcon />
          )}
        </span>
      </button>
    </li>
  )
}

export function AddMiniscriptScreen({
  parentWalletId,
  allowSeedSwitch = false,
}: {
  parentWalletId: string
  allowSeedSwitch?: boolean
}) {
  const seeds = (appState.value?.wallets ?? []).filter((wallet) => wallet.kind === 'mnemonic')
  const [selectedSeedId, setSelectedSeedId] = useState(parentWalletId)
  const [task, setTask] = useState<Task | null>(null)
  const [returnFocus, setReturnFocus] = useState<Task | null>(null)
  const parent = seeds.find(
    (wallet) => wallet.id === (allowSeedSwitch ? selectedSeedId : parentWalletId),
  )

  function back() {
    setReturnFocus(task)
    setTask(null)
  }

  if (task === 'Join with invite') return <JoinWithInvite onBack={back} />

  // A local task owns its requests and drafts. Leaving it, or changing its parent, unmounts
  // them together so a late result cannot appear in another task or under another phrase.
  if (task) {
    if (!parent) {
      return (
        <Screen title={task} onBack={back} error={missingPhrase}>
          {null}
        </Screen>
      )
    }
    if (task === 'Share a public key') {
      return <SharePublicKey key={parent.id} parent={parent} onBack={back} />
    }
    return <MiniscriptImport key={parent.id} title={task} parent={parent} onBack={back} />
  }
  return (
    <MiniscriptActions
      seeds={seeds}
      parent={parent}
      allowSeedSwitch={allowSeedSwitch}
      selectSeed={setSelectedSeedId}
      open={setTask}
      returnFocus={returnFocus}
    />
  )
}

function MiniscriptActions({
  seeds,
  parent,
  allowSeedSwitch,
  selectSeed,
  open,
  returnFocus,
}: {
  seeds: WalletSummary[]
  parent: WalletSummary | undefined
  allowSeedSwitch: boolean
  selectSeed: (id: string) => void
  open: (task: Task) => void
  returnFocus: Task | null
}) {
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const group = `divide-y divide-line ${groupClass}`
  const choosePhrase = allowSeedSwitch && (parent ? seeds.length > 1 : seeds.length > 0)

  async function create() {
    setOpening(true)
    setError(null)
    try {
      await perform('portal.openNew', null)
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setOpening(false)
    }
  }

  function row(title: Task) {
    return <ActionRow title={title} onClick={() => open(title)} focus={returnFocus === title} />
  }

  return (
    <Screen title="Vault & multisig" error={error}>
      <SettingsSection title="Signing portal">
        <ul class={group}>
          <ActionRow title="Create wallet" onClick={create} loading={opening} />
          {row('Join with invite')}
        </ul>
      </SettingsSection>
      <SettingsSection
        title="In Saffron"
        aside={
          (parent || choosePhrase) && (
            <div
              class="flex min-w-0 flex-1 items-center justify-end gap-1.5 text-xs text-content-muted"
              data-testid="seed-scope"
            >
              <span class="shrink-0">Recovery phrase</span>
              {choosePhrase ? (
                <span class="min-w-0 [&>span]:max-w-full [&_select]:max-w-full [&_select]:truncate">
                  <Select
                    label="Recovery phrase"
                    selected={parent?.id ?? ''}
                    options={[
                      ...(!parent ? [{ value: '', label: 'Choose a phrase', disabled: true }] : []),
                      ...seeds.map((seed) => ({ value: seed.id, label: seed.name })),
                    ]}
                    onSelect={selectSeed}
                  />
                </span>
              ) : (
                parent && (
                  <span class="min-w-0 truncate font-medium text-content" title={parent.name}>
                    · {parent.name}
                  </span>
                )
              )}
            </div>
          )
        }
      >
        {parent ? (
          <ul class={group}>
            {row('Restore from chain')}
            {row('Import a wallet')}
            {row('Share a public key')}
          </ul>
        ) : (
          <Notice>{missingPhrase}</Notice>
        )}
      </SettingsSection>
    </Screen>
  )
}

function JoinWithInvite({ onBack }: { onBack: () => void }) {
  const [link, setLink] = useState('')
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const form = useId()

  async function join(event: Event) {
    event.preventDefault()
    if (opening || !link.trim()) return
    setOpening(true)
    setError(null)
    try {
      await perform('portal.openInvite', { link })
      setLink('')
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setOpening(false)
    }
  }

  return (
    <Screen
      title="Join with invite"
      onBack={onBack}
      error={error}
      footer={
        <Button fullWidth type="submit" form={form} loading={opening} disabled={!link.trim()}>
          Open invite
        </Button>
      }
    >
      <form id={form} onSubmit={join}>
        <TextInput
          label="Join with portal invite link"
          value={link}
          onValueChange={setLink}
          autoFocus
          monospace
          placeholder="https://…/#secret"
          hint="Open your cosigner’s link in the signing portal."
        />
      </form>
    </Screen>
  )
}

function SharePublicKey({ parent, onBack }: { parent: WalletSummary; onBack: () => void }) {
  const [key, setKey] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    perform('miniscript.key', { parentWalletId: parent.id }).then(
      (result) => setKey(result.key),
      (caught: unknown) => setError(errorMessage(caught)),
    )
  }, [parent.id])

  return (
    <Screen
      title="Share a public key"
      onBack={onBack}
      error={error}
      footer={key && <CopyButton fullWidth value={key} label="Copy key" />}
    >
      <section class="flex flex-col gap-2">
        <h2 class="text-xs font-medium break-words text-content-muted">
          Public key from {parent.name}
        </h2>
        {key ? (
          <p class={`p-3 font-mono text-xs break-all ${groupClass}`} data-testid="miniscript-key">
            {key}
          </p>
        ) : (
          !error && (
            <p class="flex items-center gap-2 text-sm text-content-muted" role="status">
              <Spinner />
              Loading public key…
            </p>
          )
        )}
        <p class="text-sm text-content-muted">
          Share this public key with cosigners or use it in a descriptor.
        </p>
      </section>
    </Screen>
  )
}
