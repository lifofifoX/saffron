import { type MnemonicWordCount, mnemonicWordCounts } from '@saffron/core'
import { Button, Checkbox, ChoiceRow } from '@saffron/ui'
import { useState } from 'preact/hooks'
import { CopyPhraseButton, MnemonicWords, PhraseWarning } from '../../../components/recovery-phrase'
import { Screen } from '../../../components/screen'
import { errorMessage, perform } from '../../../stores/app'
import { navigate } from '../../../stores/navigation'
import { updateDraft, walletDraft } from '../../../stores/wallet-draft'

const lengthChoices = mnemonicWordCounts.map((count) => ({ value: count, label: `${count} words` }))

export function ShowMnemonicScreen() {
  const [revealed, setRevealed] = useState(false)
  const [wroteDown, setWroteDown] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const words = walletDraft.value?.mnemonic.split(' ') ?? []

  async function chooseLength(wordCount: MnemonicWordCount) {
    if (wordCount === words.length) return

    setError(null)

    try {
      const { mnemonic } = await perform('wallet.generateMnemonic', { wordCount })

      updateDraft({ mnemonic })
    } catch (caught) {
      setError(errorMessage(caught))
    }
  }

  return (
    <Screen
      title="Recovery phrase"
      error={error}
      footer={
        <Button
          fullWidth
          disabled={!revealed || !wroteDown}
          onClick={() => navigate({ name: 'confirm-mnemonic' })}
        >
          Continue
        </Button>
      }
    >
      <p class="text-sm text-content-muted">
        Write these {words.length} words down in order. They're the only way to restore this wallet.
      </p>

      {!revealed && (
        <fieldset aria-label="Phrase length">
          <ChoiceRow
            choices={lengthChoices}
            selected={words.length as MnemonicWordCount}
            onSelect={chooseLength}
          />
        </fieldset>
      )}

      <div class="relative">
        <MnemonicWords words={words} hidden={!revealed} />
        {!revealed && (
          <div class="absolute inset-0 flex items-center justify-center">
            <Button variant="secondary" onClick={() => setRevealed(true)}>
              Show phrase
            </Button>
          </div>
        )}
      </div>

      {revealed && (
        <div>
          <CopyPhraseButton words={words} onError={setError} />
        </div>
      )}

      <PhraseWarning />

      <label class="flex items-center gap-2 text-sm">
        <Checkbox checked={wroteDown} onCheckedChange={setWroteDown} />I wrote these words down
      </label>
    </Screen>
  )
}
