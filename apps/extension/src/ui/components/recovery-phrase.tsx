import { Button, CopyButton, groupClass, Notice } from '@saffron/ui'
import { useEffect, useRef, useState } from 'preact/hooks'
import { clipboardClearSeconds } from '../../shared/clipboard'
import { errorMessage, perform } from '../stores/app'

export function MnemonicWords({ words, hidden = false }: { words: string[]; hidden?: boolean }) {
  return (
    <ol
      aria-label="Recovery phrase words"
      inert={hidden}
      class={`grid grid-cols-3 gap-2 ${hidden ? 'blur-sm' : ''}`}
    >
      {words.map((word, position) => (
        <li
          key={`${position}-${word}`}
          class={`flex items-baseline gap-1.5 px-2 py-1.5 ${groupClass}`}
        >
          <span class="w-4 text-right text-[11px] text-content-muted tabular-nums">
            {position + 1}
          </span>
          <span class="font-mono text-sm" data-testid="mnemonic-word">
            {word}
          </span>
        </li>
      ))}
    </ol>
  )
}

// A copy also has the service worker clear the clipboard later, and lets the user blank it at once.
export function CopyPhraseButton({
  words,
  onError,
}: {
  words: string[]
  onError: (message: string) => void
}) {
  const [copied, setCopied] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [cleared, setCleared] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mounted = useRef(true)
  const copyVersion = useRef(0)

  useEffect(
    () => () => {
      mounted.current = false
      if (timer.current !== null) clearTimeout(timer.current)
    },
    [],
  )

  async function clearNow() {
    const version = copyVersion.current
    setClearing(true)

    try {
      await perform('clipboard.clearNow', null)
      if (!mounted.current || copyVersion.current !== version) return
      setCopied(false)
      setCleared(true)
      if (timer.current !== null) clearTimeout(timer.current)
      timer.current = setTimeout(() => {
        setCleared(false)
        timer.current = null
      }, 2_000)
    } catch (caught) {
      if (mounted.current) onError(errorMessage(caught))
    } finally {
      if (mounted.current) setClearing(false)
    }
  }

  return (
    <div class="flex flex-wrap items-center gap-2">
      <CopyButton
        value={words.join(' ')}
        label="Copy phrase"
        variant="secondary"
        size="small"
        onCopied={() => {
          copyVersion.current += 1
          setCopied(true)
          setCleared(false)
          if (timer.current !== null) {
            clearTimeout(timer.current)
            timer.current = null
          }
          perform('clipboard.clearLater', null).catch((caught) => {
            if (mounted.current) onError(errorMessage(caught))
          })
        }}
      />
      {(copied || cleared) && (
        <Button
          variant="ghost"
          size="small"
          loading={clearing}
          disabled={cleared}
          onClick={clearNow}
        >
          {cleared ? 'Clipboard cleared' : 'Clear clipboard'}
        </Button>
      )}
    </div>
  )
}

export function PhraseWarning() {
  return (
    <Notice tone="warning">
      Anyone with these words owns this wallet. A copied phrase clears after {clipboardClearSeconds}{' '}
      seconds, but clipboard history and sync can keep it.
    </Notice>
  )
}
