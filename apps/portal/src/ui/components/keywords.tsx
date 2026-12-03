import { CheckIcon } from '@saffron/ui'
import type { ComponentChildren } from 'preact'

type MonogramSize = 'sm' | 'md' | 'lg'
type MonogramTone = 'default' | 'accent' | 'warning' | 'danger'

const monogramSizes: Record<MonogramSize, string> = {
  sm: 'size-6 rounded-[6px] text-[10px]',
  md: 'size-7 rounded-[7px] text-[11px]',
  lg: 'size-9 rounded-[9px] text-[13px]',
}

const monogramTones: Record<MonogramTone, string> = {
  default: 'border-wallet-keyword-edge bg-wallet-keyword text-wallet-keyword-content',
  accent: 'border-keyword-own-edge bg-keyword-own text-keyword-own-content',
  warning: 'border-warning/35 bg-warning/14 text-warning',
  danger: 'border-danger/35 bg-danger/14 text-danger',
}

// Two-letter geometric monogram derived from a wallet's name, hidden from screen readers so the
// accessible name of every heading and link stays the wallet's own name alone.
export function VaultMonogram({
  name,
  size = 'md',
  tone = 'default',
}: {
  name: string
  size?: MonogramSize
  tone?: MonogramTone
}) {
  return (
    <span
      aria-hidden="true"
      class={[
        'inline-flex shrink-0 items-center justify-center border font-mono font-semibold tracking-tight select-none',
        monogramSizes[size],
        monogramTones[tone],
      ].join(' ')}
    >
      {vaultInitials(name)}
    </span>
  )
}

export function vaultInitials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((word) => word !== '')

  if (words.length === 0) return 'W'
  if (words.length >= 2) {
    return `${words[0]?.charAt(0) ?? ''}${words[1]?.charAt(0) ?? ''}`.toUpperCase()
  }

  return (words[0] ?? 'W').slice(0, 2).toUpperCase()
}

// A wallet's name highlighted as a first-class keyword inside prose, notices and confirmations.
export function WalletKeyword({
  name,
  withMonogram = false,
}: {
  name: string
  withMonogram?: boolean
}) {
  return (
    <span class="inline-flex max-w-full items-center gap-1.5 rounded-[6px] border border-wallet-keyword-edge bg-wallet-keyword px-2 py-0.5 align-baseline text-[13px] font-semibold leading-tight text-wallet-keyword-content">
      {withMonogram && <VaultMonogram name={name} size="sm" />}
      <span class="truncate">{name}</span>
    </span>
  )
}

type SignerKeywordProps = {
  name: string
  own?: boolean // held and confirmed by this account
  signed?: boolean // has a verified signature on the proposal being viewed
  empty?: boolean // open key slot with no key added yet
  showYou?: boolean // includes the quiet "you" marker when owned
}

// A cosigner or key slot name framed as a distinct keyword chip, so signer identities stand apart
// from surrounding copy and owned keys read immediately in burnished gold.
export function SignerKeyword({
  name,
  own = false,
  signed = false,
  empty = false,
  showYou = true,
}: SignerKeywordProps) {
  const surface = empty
    ? 'border-dashed border-edge-strong bg-transparent text-content-muted'
    : own
      ? 'border-keyword-own-edge bg-keyword-own text-keyword-own-content'
      : 'border-keyword-edge bg-keyword text-keyword-content'

  return (
    <span
      class={[
        'inline-flex max-w-full items-center gap-1.5 rounded-[6px] border px-2 py-0.5 text-[12.5px] leading-snug font-semibold tracking-[-0.005em]',
        surface,
      ].join(' ')}
    >
      {signed ? (
        <span class="shrink-0 text-success" aria-hidden="true">
          <CheckIcon size={11} />
        </span>
      ) : (
        <span
          aria-hidden="true"
          class={[
            'size-1.5 shrink-0 rounded-full',
            empty ? 'bg-content-faint/60' : own ? 'bg-accent' : 'bg-keyword-dot',
          ].join(' ')}
        />
      )}
      <span class="truncate">{name}</span>
      {own && showYou && (
        <span class="shrink-0 rounded-[4px] bg-accent/18 px-1 py-px text-[10px] leading-tight font-semibold tracking-wide text-keyword-own-content">
          <span class="sr-only"> (</span>you<span class="sr-only">)</span>
        </span>
      )}
    </span>
  )
}

// Compact monospace chip for consensus facts such as quorum ("2 of 3"), script type ("Taproot")
// and checksums.
export function QuorumTag({
  children,
  tone = 'neutral',
}: {
  children: ComponentChildren
  tone?: 'neutral' | 'accent'
}) {
  return (
    <span
      class={[
        'inline-flex shrink-0 items-center rounded-[5px] border px-1.5 py-0.5 font-mono text-[11px] leading-tight font-medium',
        tone === 'accent'
          ? 'border-keyword-own-edge bg-keyword-own text-keyword-own-content'
          : 'border-line bg-sub-band text-content-muted',
      ].join(' ')}
    >
      {children}
    </span>
  )
}
