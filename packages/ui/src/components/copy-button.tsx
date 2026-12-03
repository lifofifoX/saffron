import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { emphasizedClass, steppedBackClass } from './address-text'
import { Button, type ButtonSize, type ButtonVariant } from './button'
import { groupRowClass } from './group-classes'
import { CheckIcon, CopyIcon } from './icons'

type CopyButtonProps = {
  value: string
  label: string
  variant?: ButtonVariant
  size?: ButtonSize
  fullWidth?: boolean
  onCopied?: () => void
}

type CopyResult = 'copied' | 'failed'

const resultLabels: Record<CopyResult, string> = {
  copied: 'Copied',
  failed: "Couldn't copy",
}

const resultMilliseconds = 1500

// Once it has copied it says so for a moment, with a tick, and the primary one turns from its
// fill to a wash, so the reply shows without a line of its own under it.
export function CopyButton({
  value,
  label,
  variant = 'primary',
  size = 'medium',
  fullWidth = false,
  onCopied,
}: CopyButtonProps) {
  const { result, copy } = useCopy(value, onCopied)
  const copied = result === 'copied'

  return (
    <Button
      variant={copied && variant === 'primary' ? 'replied' : variant}
      size={size}
      fullWidth={fullWidth}
      onClick={copy}
    >
      {copied && (
        <span class={drawnTickClass}>
          <CheckIcon size={size === 'small' ? 14 : 16} />
        </span>
      )}
      {result ? resultLabels[result] : label}
    </Button>
  )
}

// A copy button as an icon, for a value shown shortened beside it. It ticks once copied.
export function CopyIconButton({ value, label }: { value: string; label: string }) {
  const { result, copy } = useCopy(value)

  if (result === 'failed') return <span class="text-xs text-danger">{resultLabels.failed}</span>

  return (
    <button
      type="button"
      aria-label={result ? resultLabels[result] : label}
      title={label}
      onClick={copy}
      class="flex size-6 shrink-0 items-center justify-center rounded-md text-content-muted transition-colors hover:bg-content/8 hover:text-content"
    >
      <CopyGlyph copied={result === 'copied'} />
    </button>
  )
}

type CopyValueProps = {
  value: string
  label: string // what the row does, like Copy ordinals address
  tail?: number // characters that always show at the end
  testId?: string // on the value, whose text is all of it
  role?: 'menuitem' // of a row that stands in a menu
  rowClass?: string // the row's box, a group's row unless it stands elsewhere
  valueClass?: string // the value's size and colour, 13 px in the text's colour unless said
  name?: ComponentChildren // stands over the value, which takes the line under it
  tone?: string // the text colour of the row's reply to a copy; without one it only ticks
  before?: () => Promise<void> // what must succeed before the value is copied
  onCopied?: () => void
  children?: ComponentChildren // what leads the row, like a name
}

const groupRowBoxClass = `px-4 py-3 ${groupRowClass}`

// The wash a copied row takes, in the tone's colour: it floods from the row's end, where the tick
// is.
const washClass = [
  'pointer-events-none absolute inset-0 -z-1 rounded-[inherit] bg-current/20',
  'ring-1 ring-current/30 ring-inset [clip-path:circle(150%_at_100%_50%)]',
  'transition-[clip-path] duration-200 ease-settle',
  'motion-safe:starting:[clip-path:circle(0_at_100%_50%)]',
].join(' ')

// The tick of a reply to a copy draws itself, from its short stroke to its long one.
const drawnTickClass = [
  '[&_path]:transition-[stroke-dashoffset] [&_path]:duration-200 [&_path]:[stroke-dasharray:1]',
  'motion-safe:[&_path]:starting:[stroke-dashoffset:-1]',
].join(' ')

// A value on one line that copies when any of the row is clicked. Its middle gives way when the row
// is too narrow; the tail always shows, and hovering shows all of it. A row with a tone replies to
// a copy in that colour: a wash under it and its tick, and the tail a pasted copy is checked
// against stands out from the rest of the value.
export function CopyValue({
  value,
  label,
  tail = 8,
  testId,
  role,
  rowClass = groupRowBoxClass,
  valueClass = 'text-[13px]',
  name,
  tone,
  before,
  onCopied,
  children,
}: CopyValueProps) {
  const { result, copy } = useCopy(value, onCopied, before)
  const copied = result === 'copied'
  const replies = copied && tone !== undefined
  const shownValue = (
    <span
      class={`flex min-w-0 font-mono ${name ? '' : 'flex-1'} ${valueClass}`}
      data-testid={testId}
    >
      <span class={`truncate ${replies ? steppedBackClass : ''}`}>{value.slice(0, -tail)}</span>
      <span class={`shrink-0 ${replies ? emphasizedClass : ''}`}>{value.slice(-tail)}</span>
    </span>
  )

  return (
    <button
      type="button"
      role={role}
      aria-label={result ? resultLabels[result] : label}
      title={value}
      onClick={copy}
      class={`group flex w-full min-w-0 items-center gap-3 text-left ${tone ? 'relative isolate' : ''} ${rowClass}`}
    >
      {replies && <span aria-hidden="true" class={`${washClass} ${tone}`} />}
      {children}
      {name ? (
        <span class="flex min-w-0 flex-1 flex-col">
          {name}
          {shownValue}
        </span>
      ) : (
        shownValue
      )}
      {result === 'failed' ? (
        <span class="shrink-0 text-xs text-danger">{resultLabels.failed}</span>
      ) : (
        <span
          class={`shrink-0 ${replies ? `${drawnTickClass} ${tone}` : 'text-content-muted group-hover:text-content'}`}
        >
          <CopyGlyph copied={copied} />
        </span>
      )}
    </button>
  )
}

// The copy mark at a row's size, a tick once copied.
function CopyGlyph({ copied }: { copied: boolean }) {
  return copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />
}

// Copy controls in this page share one clipboard. A late address check must yield to a newer click.
let latestCopy = 0

function useCopy(
  value: string,
  onCopied?: () => void,
  before?: () => Promise<void>,
): { result: CopyResult | null; copy: () => Promise<void> } {
  const [result, setResult] = useState<CopyResult | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(timer.current), [])

  async function copy() {
    const request = ++latestCopy
    let reply: CopyResult
    try {
      if (before) await before()
      if (request !== latestCopy) return
      await navigator.clipboard.writeText(value)
      reply = 'copied'
    } catch {
      reply = 'failed'
    }

    clearTimeout(timer.current)
    setResult(reply)
    timer.current = setTimeout(() => setResult(null), resultMilliseconds)

    if (reply === 'copied') onCopied?.()
  }

  return { result, copy }
}
