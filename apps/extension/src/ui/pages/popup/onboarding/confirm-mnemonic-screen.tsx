import { Button, Notice, TextInput } from '@saffron/ui'
import { useMemo, useState } from 'preact/hooks'
import { Screen } from '../../../components/screen'
import { errorMessage } from '../../../stores/app'
import { navigate } from '../../../stores/navigation'
import { finishDraft, needsPassword, walletDraft } from '../../../stores/wallet-draft'

const checkedWordCount = 3

export function ConfirmMnemonicScreen() {
  const words = walletDraft.value?.mnemonic.split(' ') ?? []
  const positions = useMemo(() => randomPositions(words.length), [words.length])
  const [answers, setAnswers] = useState<Record<number, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [finishing, setFinishing] = useState(false)
  const answerAt = (position: number) => answers[position]?.trim().toLowerCase() ?? ''
  const allCorrect = positions.every((position) => answerAt(position) === words[position])
  const allAnswered = positions.every((position) => answerAt(position) !== '')
  // A word still being typed is no wrong word yet.
  const someWrong = positions.some(
    (position) => !(words[position] ?? '').startsWith(answerAt(position)),
  )

  async function confirm() {
    if (needsPassword()) {
      navigate({ name: 'set-password' })
      return
    }

    setFinishing(true)

    try {
      await finishDraft(null)
    } catch (caught) {
      setError(errorMessage(caught))
      setFinishing(false)
    }
  }

  return (
    <Screen
      title="Check your phrase"
      error={error}
      footer={
        <Button fullWidth disabled={!allCorrect} loading={finishing} onClick={confirm}>
          Continue
        </Button>
      }
    >
      <p class="text-sm text-content-muted">
        Enter these words from your recovery phrase, each in full.
      </p>
      {positions.map((position) => (
        <TextInput
          key={position}
          label={`Word #${position + 1}`}
          value={answers[position] ?? ''}
          monospace
          onValueChange={(value) => setAnswers({ ...answers, [position]: value })}
        />
      ))}
      {allAnswered && someWrong && (
        <Notice tone="warning">
          These aren't this phrase's words. Go back and check them against your copy.
        </Notice>
      )}
    </Screen>
  )
}

function randomPositions(wordCount: number): number[] {
  const positions = new Set<number>()
  const random = new Uint32Array(1)

  while (positions.size < Math.min(checkedWordCount, wordCount)) {
    crypto.getRandomValues(random)
    positions.add((random[0] ?? 0) % wordCount)
  }

  return [...positions].sort((first, second) => first - second)
}
