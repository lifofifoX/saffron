import { maximumKeyNameLength } from '@saffron/miniscript/limits'
import {
  ArrowUpRightIcon,
  Badge,
  Button,
  CloseIcon,
  CopyButton,
  CopyIconButton,
  groupClass,
  Notice,
  ScriptText,
  scriptTypeNames,
} from '@saffron/ui'
import type { BackupStep, MiniscriptDetails } from '../../../../shared/wallet-types'
import { Fact, FactList } from '../../../components/fact-list'
import { IconButton } from '../../../components/icon-button'
import { InlineField } from '../../../components/inline-field'
import { Sheet } from '../../../components/sheet'
import type { PortalOpener } from '../../../hooks/portal-opener'
import { BackupOnChain, type OnChainBackupState } from './backup-on-chain'
import { BackupAgain, BackupPrompt } from './backup-prompt'

export type DetailsSheetKind = 'keys' | 'script' | 'backup'

type WalletDetailsSheetProps = {
  sheet: DetailsSheetKind | null
  walletId: string
  details: MiniscriptDetails
  backupStep: BackupStep | null
  onChain: OnChainBackupState
  portal: PortalOpener
  labelOf: (position: number) => string
  renaming: number | null
  renameError: string | null
  onStartRename: (position: number) => void
  onSaveRename: (position: number, name: string) => Promise<void>
  onCancelRename: () => void
  onClose: () => void
}

// Rising inspector sheet for one dense part of a miniscript wallet's details: its keys, its
// compiled script and descriptor, or its file and on-chain backups.
export function WalletDetailsSheet({
  sheet,
  walletId,
  details,
  backupStep,
  onChain,
  portal,
  labelOf,
  renaming,
  renameError,
  onStartRename,
  onSaveRename,
  onCancelRename,
  onClose,
}: WalletDetailsSheetProps) {
  const title =
    sheet === 'keys'
      ? `Keys (${details.keys.length})`
      : sheet === 'script'
        ? 'Script & descriptor'
        : 'Backup'

  return (
    <Sheet
      open={sheet !== null}
      title={title}
      heading={
        sheet ? (
          <div class="flex items-center justify-between gap-2">
            <h2 class="text-base font-semibold">{title}</h2>
            <IconButton label="Close" onClick={onClose}>
              <CloseIcon size={16} />
            </IconButton>
          </div>
        ) : undefined
      }
      onClose={onClose}
    >
      {sheet === 'keys' && (
        <div class="flex max-h-[68vh] flex-col gap-3 overflow-y-auto [&>*]:shrink-0">
          <ul class={`flex flex-col divide-y divide-line ${groupClass}`}>
            {details.keys.map((key) => (
              <li
                key={key.position}
                class="flex flex-col gap-1.5 px-3 py-2.5"
                data-testid="wallet-key"
              >
                <div class="flex min-h-7 items-center gap-2">
                  <span class="flex min-w-0 flex-1 items-center gap-2 text-sm font-medium">
                    {!details.portalLinked && renaming === key.position ? (
                      <InlineField
                        label={`Name for ${labelOf(key.position)}`}
                        value={labelOf(key.position)}
                        maxLength={maximumKeyNameLength}
                        textClass="text-sm font-medium"
                        onSave={(name) => onSaveRename(key.position, name)}
                        onCancel={onCancelRename}
                      />
                    ) : (
                      labelOf(key.position)
                    )}
                    {key.yours && (
                      <Badge tone="accent" title={details.parentName}>
                        {details.parentName}
                      </Badge>
                    )}
                  </span>
                  <div class="flex shrink-0 items-center gap-1">
                    {!details.portalLinked && renaming !== key.position && (
                      <Button
                        size="small"
                        variant="ghost"
                        disabled={renaming !== null}
                        onClick={() => onStartRename(key.position)}
                      >
                        Rename
                      </Button>
                    )}
                    <CopyIconButton
                      value={key.expression}
                      label={`Copy ${labelOf(key.position)} public key`}
                    />
                  </div>
                </div>
                <span class="font-mono text-[11px] leading-relaxed break-all text-content-muted select-text">
                  {key.expression}
                </span>
              </li>
            ))}
          </ul>

          {renameError && <Notice>{renameError}</Notice>}

          {details.portalLinked && (
            <>
              <p class="text-xs text-content-muted" data-testid="key-names-source">
                Cosigners name the keys in the portal. Saffron shows the names from when the wallet
                was saved here, and Save to Saffron in the portal brings newer ones.
              </p>
              {portal.error && <Notice>{portal.error}</Notice>}
              <Button
                fullWidth
                variant="secondary"
                loading={portal.opening}
                onClick={() => portal.open()}
              >
                Edit in portal
                <ArrowUpRightIcon size={14} />
              </Button>
            </>
          )}
        </div>
      )}

      {sheet === 'script' && (
        <div class="flex max-h-[68vh] flex-col gap-3 overflow-y-auto [&>*]:shrink-0">
          <ScriptText script={details.script} keyNames={details.keyNames} testId="wallet-script" />
          <div class={`px-3 ${groupClass}`}>
            <FactList>
              <Fact label="Script type">
                <span class="font-medium">{scriptTypeNames[details.context]}</span>
              </Fact>
              <Fact label="Checksum">
                <span class="font-mono text-[12.5px] font-medium">{details.checksum}</span>
              </Fact>
            </FactList>
          </div>
          <CopyButton fullWidth value={details.descriptor} label="Copy descriptor" />
        </div>
      )}

      {sheet === 'backup' && (
        <div class="flex max-h-[68vh] flex-col gap-3 overflow-y-auto [&>*]:shrink-0">
          {backupStep ? (
            <section class="flex flex-col gap-3 rounded-group border border-warning/40 bg-warning/5 px-3 py-3">
              <h3 class="text-sm font-semibold">Backup needed</h3>
              <BackupPrompt walletId={walletId} step={backupStep} />
            </section>
          ) : (
            <BackupAgain walletId={walletId} />
          )}
          <BackupOnChain state={onChain} portal={portal} linked={details.portalLinked} />
        </div>
      )}
    </Sheet>
  )
}
