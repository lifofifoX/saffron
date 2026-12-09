import { CopyButton, groupClass, Notice } from '@saffron/ui'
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

// A copy also has the service worker clear the clipboard later.
export function CopyPhraseButton({
  words,
  onError,
}: {
  words: string[]
  onError: (message: string) => void
}) {
  return (
    <CopyButton
      value={words.join(' ')}
      label="Copy phrase"
      variant="secondary"
      size="small"
      onCopied={() =>
        perform('clipboard.clearLater', null).catch((caught) => onError(errorMessage(caught)))
      }
    />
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
