import { createEsploraClient } from '@saffron/chain'
import { type ChainTip, chainTipOf } from '@saffron/core'
import { type CompileRequest, maximumWalletNameLength } from '@saffron/miniscript'
import {
  Button,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChoiceRow,
  Notice,
  openerClass,
  scriptTypeNames,
  TextArea,
  TextInput,
} from '@saffron/ui'
import { useEffect, useState } from 'preact/hooks'
import { requireStillSignedIn, signedInSession } from '../../account/session'
import { esploraUrl, portalNetwork } from '../../config'
import { createWallet } from '../../events/create-wallet'
import type { SetupEvent } from '../../events/wallet-events'
import { newWalletSecret } from '../../events/wallet-keys'
import { previewPolicy } from '../../setup/policy-preview'
import { contextFor, isDescriptorText } from '../../setup/setup-text'
import {
  buildPresetPolicy,
  defaultPreset,
  type PresetSpec,
  pickedPreset,
  presetProblem,
  templateTexts,
} from '../../setup/templates'
import { iconButtonClass } from '../components/icon-button-class'
import { QuorumTag } from '../components/keywords'
import { Link } from '../components/link'
import { type BuilderMode, PolicySentence, TemplateTrack } from '../components/policy-builder'
import { PolicyPreview, PolicyProblem, usePolicyPreview } from '../components/policy-preview'
import { errorMessage } from '../error-message'
import { showWallet } from '../navigation'

const contexts = (['tr', 'wsh'] as const).map((value) => ({ value, label: scriptTypeNames[value] }))

type TipRead = { tip: ChainTip } | { error: string }

// A new wallet: its name, the shape of its policy, and the policy as sentences, a spend path to a
// box, with signer keyword chips and exact block waits. The script type and raw policy sit cleanly
// behind a toggle.
export function CreatePage() {
  const [name, setName] = useState('')
  const network = portalNetwork
  const [context, setContext] = useState<CompileRequest['context']>('tr')
  const [mode, setMode] = useState<BuilderMode>('multisig')
  const [spec, setSpec] = useState<PresetSpec>(() => defaultPreset('multisig'))
  const [text, setText] = useState(templateTexts.multisig)
  const [showAdvanced, setShowAdvanced] = useState(false)
  // The raw policy stays where the member finds it, behind the script type for a template and on
  // the page for Custom: editing a template's text makes it custom, and moving the field then
  // would take the focus from under the typing.
  const [policyInAdvanced, setPolicyInAdvanced] = useState(true)
  const [tipRead, setTipRead] = useState<TipRead | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const tip = tipRead && 'tip' in tipRead ? tipRead.tip : null
  const tipHeight = tip?.tipHeight ?? null
  const scriptType = contextFor(text, context)
  const visualProblem = mode === 'custom' ? null : presetProblem(spec)
  const preview = usePolicyPreview(visualProblem ? null : { text, context: scriptType, network })
  // What the engine made of the text is what Create makes: not while it is still of a text since
  // changed.
  const previewed = preview.current && preview.shown?.kind === 'ready'
  const creatable = tipHeight !== null && visualProblem === null && previewed

  useEffect(() => {
    setTipRead(null)
    createEsploraClient(esploraUrl(network))
      .tip(network)
      .then(
        (block) => setTipRead({ tip: chainTipOf(block) }),
        (caught: unknown) => setTipRead({ error: errorMessage(caught) }),
      )
  }, [attempt])

  function pickMode(next: BuilderMode) {
    setMode(next)
    setPolicyInAdvanced(next !== 'custom')
    setError(null)

    if (next === 'custom') {
      setShowAdvanced(true)
      return
    }

    updateSpec(pickedPreset(next, mode === 'custom' ? null : spec))
  }

  // The text is the template's settings written out, so settings that make no policy leave none:
  // the one they made before isn't theirs, to read behind the script type or to create as Custom.
  function updateSpec(next: PresetSpec) {
    setSpec(next)
    setError(null)
    setText(presetProblem(next) === null ? buildPresetPolicy(next) : '')
  }

  function editRaw(changed: string) {
    setText(changed)
    setMode('custom')
    setError(null)
  }

  function pickContext(picked: CompileRequest['context']) {
    setContext(picked)
    setError(null)
  }

  async function create(event: Event) {
    event.preventDefault()

    if (!creatable || tipHeight === null) return

    setCreating(true)
    setError(null)

    try {
      // The session that asked, whoever is signed in by the time the policy compiles.
      const session = signedInSession()

      await previewPolicy(text, scriptType, network)
      requireStillSignedIn(session)

      const secret = newWalletSecret()
      const setup: SetupEvent = {
        kind: 'setup',
        name: name.trim() || 'Miniscript wallet',
        network,
        context: scriptType,
        text,
        keyNames: null,
        createdAtHeight: tipHeight,
      }

      await createWallet(secret, session, [setup])
      requireStillSignedIn(session)
      showWallet(secret)
    } catch (caught) {
      setError(errorMessage(caught))
      setCreating(false)
    }
  }

  const policyField = (
    <TextArea
      label="Policy"
      value={text}
      rows={3}
      placeholder="A policy, miniscript or descriptor"
      onValueChange={editRaw}
    />
  )

  return (
    <form class="flex flex-col gap-6" onSubmit={create}>
      <div class="flex items-center justify-between gap-3">
        <div class="flex items-center gap-1">
          <Link href="/" label="Back" class={`-ml-2 ${iconButtonClass}`}>
            <ChevronLeftIcon size={18} />
          </Link>
          <h1 class="text-[22px] leading-tight font-semibold tracking-tight">New wallet</h1>
        </div>
        {tipHeight !== null && <QuorumTag>Block {tipHeight.toLocaleString('en-US')}</QuorumTag>}
      </div>

      <TextInput
        label="Name"
        value={name}
        placeholder="Treasury"
        maxLength={maximumWalletNameLength}
        onValueChange={setName}
      />

      <TemplateTrack mode={mode} onPick={pickMode} />

      {mode !== 'custom' && <PolicySentence spec={spec} onChange={updateSpec} />}
      {!policyInAdvanced && policyField}

      {(!isDescriptorText(text) || policyInAdvanced) && (
        <section class="flex flex-col gap-3">
          <button
            type="button"
            aria-expanded={showAdvanced}
            data-testid="toggle-advanced"
            onClick={() => setShowAdvanced(!showAdvanced)}
            class={`-ml-2 self-start text-[13.5px] ${openerClass}`}
          >
            <span class="text-content-muted">Script type</span>
            <QuorumTag>{scriptTypeNames[scriptType]}</QuorumTag>
            <span
              class={`text-content-faint transition-transform ${showAdvanced ? 'rotate-180' : ''}`}
            >
              <ChevronDownIcon size={15} />
            </span>
          </button>

          {showAdvanced && (
            <div class="flex flex-col gap-4">
              {!isDescriptorText(text) && (
                <ChoiceRow
                  label="Script type"
                  choices={contexts}
                  selected={context}
                  onSelect={pickContext}
                />
              )}
              {policyInAdvanced && policyField}
            </div>
          )}
        </section>
      )}

      {mode === 'custom' ? (
        <PolicyPreview shown={preview.shown} tip={tip} onRetry={preview.retry} />
      ) : (
        preview.shown?.kind === 'failed' && (
          <PolicyProblem problem={preview.shown} onRetry={preview.retry} />
        )
      )}

      {tipRead && 'error' in tipRead && (
        <div class="flex flex-wrap items-center gap-3">
          <Notice>Couldn't read the chain tip: {tipRead.error}</Notice>
          <Button variant="secondary" size="small" onClick={() => setAttempt(attempt + 1)}>
            Try again
          </Button>
        </div>
      )}
      {error && <Notice>{error}</Notice>}

      <div>
        <Button type="submit" loading={creating} disabled={!creatable}>
          Create
        </Button>
      </div>
    </form>
  )
}
