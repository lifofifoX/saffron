import {
  ArrowUpRightIcon,
  Badge,
  Button,
  ChevronRightIcon,
  CodeIcon,
  CopyIconButton,
  describeConditions,
  groupClass,
  groupRowClass,
  KeyIcon,
  Notice,
  policyWithoutScriptType,
  ShieldIcon,
  SpendPathList,
  scriptTypeNames,
} from '@saffron/ui'
import type { ComponentChild } from 'preact'
import { useEffect, useId, useLayoutEffect, useState } from 'preact/hooks'
import { sharedWalletDisclosure } from '../../../../shared/portal-sharing'
import type { BackupStep, MiniscriptDetails } from '../../../../shared/wallet-types'
import { Fact, FactList } from '../../../components/fact-list'
import { Screen } from '../../../components/screen'
import { SyncingPlaceholder } from '../../../components/syncing-placeholder'
import { describeHeldPaths, describeSoloKeys } from '../../../format/wallet-path'
import { type PortalOpener, usePortalOpener } from '../../../hooks/portal-opener'
import { appState, errorMessage, perform, snapshot } from '../../../stores/app'
import { describeBackupOnChain, type OnChainBackupState, useBackupOnChain } from './backup-on-chain'
import { BackupPrompt } from './backup-prompt'
import { type DetailsSheetKind, WalletDetailsSheet } from './wallet-details-sheets'

// What a miniscript wallet is: who can spend, its summary facts, and rows that open sheets for its
// keys, compiled script and backups. It opens in the portal from here.
export function WalletDetailsScreen({ walletId }: { walletId: string }) {
  const [details, setDetails] = useState<MiniscriptDetails | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loads, setLoads] = useState(0)
  const portal = usePortalOpener(walletId)
  // Start checking the on-chain backup right beside wallet.details instead of waiting for render.
  const onChain = useBackupOnChain(walletId)
  const summary = appState.value?.wallets.find((wallet) => wallet.id === walletId)
  const title = summary?.name ?? 'Wallet'

  useLayoutEffect(() => {
    let current = true

    perform('wallet.details', { walletId }).then(
      (loaded) => {
        if (!current) return

        setDetails(loaded)
        setError(null)
      },
      (caught: unknown) => {
        if (current) setError(errorMessage(caught))
      },
    )

    return () => {
      current = false
    }
  }, [walletId, loads])

  // The wallet is shared in a portal from another tab, which changes what this screen offers: a
  // wallet at a portal takes its key names from there. A screen left open meanwhile reads the
  // wallet again when it is back in sight, or back in use: the side panel stays in sight beside
  // the portal's tab all along. Coalesce back-to-back visibilitychange + focus events in one turn.
  useEffect(() => {
    let queued = false
    let active = true
    const readAgain = () => {
      if (document.hidden || queued) return
      queued = true
      queueMicrotask(() => {
        queued = false
        if (active && !document.hidden) setLoads((count) => count + 1)
      })
    }

    document.addEventListener('visibilitychange', readAgain)
    window.addEventListener('focus', readAgain)

    return () => {
      active = false
      document.removeEventListener('visibilitychange', readAgain)
      window.removeEventListener('focus', readAgain)
    }
  }, [])

  if (error) {
    return (
      <Screen title={title}>
        <Notice>{error}</Notice>
      </Screen>
    )
  }

  if (!details) {
    return (
      <Screen title={title}>
        <SyncingPlaceholder />
      </Screen>
    )
  }

  return (
    <WalletDetailsContent
      key={walletId}
      walletId={walletId}
      title={title}
      details={details}
      onChain={onChain}
      backupStep={summary?.backupStep ?? null}
      portal={portal}
      onReload={() => setLoads((count) => count + 1)}
    />
  )
}

type WalletDetailsContentProps = {
  walletId: string
  title: string
  details: MiniscriptDetails
  onChain: OnChainBackupState
  backupStep: BackupStep | null
  portal: PortalOpener
  onReload: () => void
}

function WalletDetailsContent({
  walletId,
  title,
  details,
  onChain,
  backupStep,
  portal,
  onReload,
}: WalletDetailsContentProps) {
  const [sheet, setSheet] = useState<DetailsSheetKind | null>(null)
  const [renaming, setRenaming] = useState<number | null>(null)
  const [renameError, setRenameError] = useState<string | null>(null)

  useEffect(() => {
    if (details.portalLinked) setRenaming(null)
  }, [details.portalLinked])

  const labelOf = (position: number) => details.keyNames[position] ?? ''
  const policy = policyWithoutScriptType(details.policySummary, details.context)
  const keysSummary = details.keys
    .map((key) =>
      key.yours ? `${labelOf(key.position)} (${details.parentName})` : labelOf(key.position),
    )
    .join(', ')
  const backupSummary = backupStep
    ? 'Backup file required before receiving'
    : `File saved · ${describeBackupOnChain(onChain)}`

  function closeSheet() {
    setSheet(null)
    setRenaming(null)
    setRenameError(null)
  }

  async function renameKey(position: number, name: string) {
    setRenameError(null)

    try {
      await perform('wallet.renameKey', { walletId, position, name })
    } catch (caught) {
      setRenameError(errorMessage(caught))
    } finally {
      // A refused rename reads the wallet again too: it may be at a portal now.
      onReload()
      setRenaming(null)
    }
  }

  return (
    <Screen
      title={title}
      footer={
        <div class="flex flex-col gap-2">
          {!sheet && portal.error && <Notice>{portal.error}</Notice>}
          {!details.portalLinked && (
            <p class="text-xs text-content-muted" data-testid="share-disclosure">
              {sharedWalletDisclosure}
            </p>
          )}
          <Button
            fullWidth
            variant="secondary"
            loading={portal.opening}
            onClick={() => portal.open()}
          >
            {details.portalLinked ? 'Open in portal' : 'Share in portal'}
            {details.portalLinked && <ArrowUpRightIcon size={14} />}
          </Button>
        </div>
      }
    >
      {backupStep && (
        <section class="flex flex-col gap-3 rounded-group border border-warning/40 bg-warning/5 px-3 py-3">
          <h2 class="text-sm font-semibold">Backup needed</h2>
          <BackupPrompt walletId={walletId} step={backupStep} />
        </section>
      )}

      <SpendPathList
        paths={details.paths}
        labelOf={labelOf}
        tip={
          snapshot.value?.walletId === walletId
            ? { tipHeight: snapshot.value.tipHeight, tipMedianTime: snapshot.value.tipMedianTime }
            : null
        }
      />

      {details.soloKeys.length > 0 && (
        <Notice tone="warning">{describeSoloKeys(details.soloKeys, labelOf)}</Notice>
      )}
      {details.heldPaths.length > 0 && (
        <Notice tone="warning">
          {describeHeldPaths(
            details.heldPaths.flatMap((index) => {
              const path = details.paths[index]

              return path ? [describeConditions(path, labelOf)] : []
            }),
          )}
        </Notice>
      )}

      <div class={`px-3 ${groupClass}`}>
        <FactList>
          <Fact label="Policy">
            <span class="truncate font-medium" title={policy}>
              {policy}
            </span>
          </Fact>
          <Fact label="Script type">
            <span class="font-medium">{scriptTypeNames[details.context]}</span>
          </Fact>
          <Fact label={details.signs ? 'Signs with' : 'Added under'}>
            {details.signs ? (
              <Badge tone="accent" title={details.parentName}>
                {details.parentName}
              </Badge>
            ) : (
              <span class="truncate font-medium" title={details.parentName}>
                {details.parentName}
              </span>
            )}
          </Fact>
          <Fact label="Checksum">
            <span class="font-mono text-[12.5px] font-medium">{details.checksum}</span>
            <span class="ml-1 -mr-1 flex shrink-0 items-center">
              <CopyIconButton value={details.descriptor} label="Copy descriptor" />
            </span>
          </Fact>
        </FactList>
      </div>

      <ul class={`divide-y divide-line ${groupClass}`}>
        <DetailRow
          icon={<KeyIcon size={16} />}
          title="Keys"
          count={details.keys.length}
          detail={keysSummary}
          onClick={() => setSheet('keys')}
        />
        <DetailRow
          icon={<CodeIcon size={16} />}
          title="Script & descriptor"
          detail={details.script.replaceAll(/,\s*/g, ', ')}
          monospace
          onClick={() => setSheet('script')}
        />
        <DetailRow
          icon={<ShieldIcon size={16} />}
          title="Backup"
          detail={backupSummary}
          tone={backupStep ? 'warning' : onChain.status === 'found' ? 'success' : 'neutral'}
          onClick={() => setSheet('backup')}
        />
      </ul>

      <WalletDetailsSheet
        sheet={sheet}
        walletId={walletId}
        details={details}
        backupStep={backupStep}
        onChain={onChain}
        portal={portal}
        labelOf={labelOf}
        renaming={renaming}
        renameError={renameError}
        onStartRename={setRenaming}
        onSaveRename={renameKey}
        onCancelRename={() => setRenaming(null)}
        onClose={closeSheet}
      />
    </Screen>
  )
}

type DetailRowTone = 'neutral' | 'success' | 'warning'

const tileToneClasses: Record<DetailRowTone, string> = {
  neutral: 'bg-surface-raised text-content-muted',
  success: 'bg-success/15 text-success',
  warning: 'bg-warning/15 text-warning',
}

const detailToneClasses: Record<DetailRowTone, string> = {
  neutral: 'text-content-muted',
  success: 'text-success',
  warning: 'text-warning',
}

function DetailRow({
  icon,
  title,
  count,
  detail,
  monospace = false,
  tone = 'neutral',
  onClick,
}: {
  icon: ComponentChild
  title: string
  count?: number
  detail: string
  monospace?: boolean
  tone?: DetailRowTone
  onClick: () => void
}) {
  const descriptionId = useId()

  return (
    <li>
      <button
        type="button"
        aria-label={title}
        aria-describedby={descriptionId}
        onClick={onClick}
        class={`flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left ${groupRowClass}`}
      >
        <span
          aria-hidden="true"
          class={`flex size-9 shrink-0 items-center justify-center rounded-control ${tileToneClasses[tone]}`}
        >
          {icon}
        </span>
        <span class="min-w-0 flex-1">
          <span class="flex items-center gap-1.5 text-sm font-medium">
            {title}
            {count !== undefined && (
              <span class="font-mono text-[11px] font-normal text-content-faint">{count}</span>
            )}
          </span>
          <span
            id={descriptionId}
            class={`block truncate text-xs ${monospace ? 'font-mono' : ''} ${detailToneClasses[tone]}`}
          >
            {detail}
          </span>
        </span>
        <span class="shrink-0 text-content-faint">
          <ChevronRightIcon />
        </span>
      </button>
    </li>
  )
}
