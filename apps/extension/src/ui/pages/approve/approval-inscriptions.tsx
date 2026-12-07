import {
  AddressText,
  CopyIconButton,
  InscriptionIdText,
  inscriptionLabel,
  moreInscriptionsMessage,
  NumberSignIcon,
} from '@saffron/ui'
import type { ComponentChildren } from 'preact'
import type { InscriptionName } from '../../../shared/wallet-types'
import { InscriptionIcon } from '../../components/inscription-media'
import { MarkTile, tileSizes } from '../../components/mark-tile'

type ThumbSize = 'row' | 'small' | 'medium'

const thumbTileSize: Record<ThumbSize, keyof typeof tileSizes> = {
  row: 'row',
  small: 'heading',
  medium: 'preview',
}

export function CopyableAddress({
  address,
  label = 'Copy address',
  compact = false,
  testId,
}: {
  address: string
  label?: string
  compact?: boolean
  testId?: string
}) {
  return (
    <div class={compact ? 'leading-normal' : 'leading-relaxed'}>
      <AddressText address={address} compact={compact} {...(testId ? { testId } : {})} />
      <span class="ml-1 inline-flex align-middle">
        <CopyIconButton value={address} label={label} />
      </span>
    </div>
  )
}

export function CopyableInscriptionId({ id, compact = false }: { id: string; compact?: boolean }) {
  return (
    <div class={compact ? 'leading-[1.45]' : 'leading-relaxed'}>
      <InscriptionIdText id={id} compact={compact} />
      <span class="ml-1 inline-flex align-middle">
        <CopyIconButton value={id} label="Copy inscription ID" />
      </span>
    </div>
  )
}

// Above-the-fold approval thumbnails skip IntersectionObserver so their content fetches right away.
export const eagerApprovalThumbnails = 4

// Sandboxed inscription preview when ord gave its content URL and type, else Saffron's number mark.
export function ApprovalInscriptionThumb({
  inscription,
  size = 'medium',
  eager = false,
}: {
  inscription: InscriptionName
  size?: ThumbSize
  eager?: boolean
}) {
  const tileSize = thumbTileSize[size]

  return (
    <MarkTile tone="ordinals" size={tileSize}>
      {inscription.contentUrl && inscription.contentType ? (
        <InscriptionIcon
          key={inscription.id}
          eager={eager}
          inscription={{
            id: inscription.id,
            number: inscription.number,
            contentType: inscription.contentType,
            contentUrl: inscription.contentUrl,
          }}
        />
      ) : (
        <NumberSignIcon size={tileSizes[tileSize].mark} />
      )}
    </MarkTile>
  )
}

type ApprovalInscriptionCardProps = {
  inscription: InscriptionName
  subtext?: ComponentChildren
  size?: ThumbSize
  idLabel?: string
  eager?: boolean
}

export function ApprovalInscriptionCard({
  inscription,
  subtext,
  size = 'medium',
  idLabel,
  eager = false,
}: ApprovalInscriptionCardProps) {
  return (
    <div class="flex flex-col gap-2.5">
      <div class="flex items-center gap-3">
        <ApprovalInscriptionThumb inscription={inscription} size={size} eager={eager} />
        <div class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span
            class={
              size === 'medium'
                ? 'text-base leading-snug font-semibold'
                : 'text-sm leading-snug font-semibold'
            }
          >
            {inscriptionLabel(inscription)}
          </span>
          {subtext && <span class="text-xs text-content-muted tabular-nums">{subtext}</span>}
        </div>
      </div>
      <div class={idLabel ? 'flex flex-col gap-0.5 border-t border-line pt-2' : ''}>
        {idLabel && <span class="text-[11px] font-medium text-content-faint">{idLabel}</span>}
        <CopyableInscriptionId id={inscription.id} />
      </div>
    </div>
  )
}

type ApprovalInscriptionListProps = {
  inscriptions: readonly InscriptionName[]
  count: number
  size?: ThumbSize
  eagerCount?: number
  testId?: string
}

export function ApprovalInscriptionList({
  inscriptions,
  count,
  size = 'small',
  eagerCount = 0,
  testId,
}: ApprovalInscriptionListProps) {
  const more = count - inscriptions.length

  return (
    <div class="flex flex-col gap-2.5" data-testid={testId}>
      {inscriptions.map((inscription, index) => (
        <ApprovalInscriptionCard
          key={inscription.id}
          inscription={inscription}
          size={size}
          eager={index < eagerCount}
        />
      ))}
      {more > 0 && <span class="text-xs text-content-muted">{moreInscriptionsMessage(more)}</span>}
    </div>
  )
}
