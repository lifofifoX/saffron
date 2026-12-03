import {
  keyNameProblem,
  maximumKeyNameLength,
  maximumRelativeBlocks,
  maximumWalletKeys,
} from '@saffron/miniscript'
import {
  CloseIcon,
  choiceClasses,
  describeBlockWait,
  fieldClasses,
  groupClass,
  Notice,
  PlusIcon,
  Select,
  SpendPathOr,
  spendPathItemClass,
  trackClass,
  trackCornerClass,
} from '@saffron/ui'
import type { ComponentChildren } from 'preact'
import { useState } from 'preact/hooks'
import {
  type PresetSpec,
  presetProblem,
  type TemplateKind,
  templateKinds,
  templateNames,
  waitChoices,
} from '../../setup/templates'

export type BuilderMode = TemplateKind | 'custom'

type TemplateTrackProps = {
  mode: BuilderMode
  onPick: (mode: BuilderMode) => void
}

const modes: readonly { kind: BuilderMode; title: string }[] = [
  ...templateKinds.map((kind) => ({ kind, title: templateNames[kind] })),
  { kind: 'custom', title: 'Custom' },
]

// The shapes a policy can start from, and writing one's own.
export function TemplateTrack({ mode, onPick }: TemplateTrackProps) {
  return (
    <fieldset aria-label="Template" class={`grid min-w-0 grid-cols-2 sm:grid-cols-5 ${trackClass}`}>
      {modes.map(({ kind, title }) => (
        <button
          key={kind}
          type="button"
          aria-pressed={mode === kind}
          data-testid={`template-${kind}`}
          onClick={() => onPick(kind)}
          class={`${choiceClasses(mode === kind)} min-h-8 px-2 py-1 text-[13px] font-medium`}
        >
          {title}
        </button>
      ))}
    </fieldset>
  )
}

type PolicySentenceProps = {
  spec: PresetSpec
  onChange: (next: PresetSpec) => void
}

// A template's policy as the sentences it means, one spend path to a box with "or" between them,
// as SpendPathList draws a finished policy: any one path can spend. Who signs stands on the left
// and when on the right, a wait in the accent colour, so a path that opens later stands apart from
// one that can spend any time. Signer names are keyword chips, and a wait lists its exact blocks
// first with the rough time beside them.
export function PolicySentence({ spec, onChange }: PolicySentenceProps) {
  const problem = presetProblem(spec)

  return (
    <div class="flex flex-col gap-3" data-testid="visual-policy-editor">
      <ul class="grid grid-cols-1 gap-x-8 sm:grid-cols-[minmax(0,1fr)_auto]">
        {spec.kind === 'multisig' && (
          <Path>
            Any
            <Stepper
              threshold={spec.threshold}
              total={spec.signers.length}
              onChange={(threshold) => onChange({ ...spec, threshold })}
            />
            of
            <Signers
              signers={spec.signers}
              min={2}
              max={maximumWalletKeys}
              onChange={(signers) =>
                onChange({ ...spec, signers, threshold: Math.min(spec.threshold, signers.length) })
              }
            />
            can spend
          </Path>
        )}

        {spec.kind === 'inheritance' && (
          <>
            <Path when={anyTime}>
              <NameField
                label="Owner key name"
                name={spec.owner}
                names={[spec.owner, spec.heir]}
                position={0}
                onChange={(owner) => onChange({ ...spec, owner })}
              />
              can spend
            </Path>
            <Path
              later
              when={
                <After>
                  <Wait
                    blocks={spec.waitBlocks}
                    onChange={(waitBlocks) => onChange({ ...spec, waitBlocks })}
                  />
                </After>
              }
            >
              <NameField
                label="Heir key name"
                name={spec.heir}
                names={[spec.owner, spec.heir]}
                position={1}
                onChange={(heir) => onChange({ ...spec, heir })}
              />
              can spend
            </Path>
          </>
        )}

        {spec.kind === 'recovery' && (
          <>
            <Path when={anyTime}>
              <NameField
                label="Owner key name"
                name={spec.owner}
                names={[spec.owner, ...spec.recoverySigners]}
                position={0}
                onChange={(owner) => onChange({ ...spec, owner })}
              />
              can spend
            </Path>
            <Path
              later
              when={
                <After>
                  <Wait
                    blocks={spec.waitBlocks}
                    onChange={(waitBlocks) => onChange({ ...spec, waitBlocks })}
                  />
                </After>
              }
            >
              Any
              <Stepper
                threshold={spec.threshold}
                total={spec.recoverySigners.length}
                onChange={(threshold) => onChange({ ...spec, threshold })}
              />
              of
              <Signers
                signers={spec.recoverySigners}
                otherNames={[spec.owner]}
                min={1}
                max={maximumWalletKeys - 1}
                onChange={(recoverySigners) =>
                  onChange({
                    ...spec,
                    recoverySigners,
                    threshold: Math.min(spec.threshold, recoverySigners.length),
                  })
                }
              />
              can spend
            </Path>
          </>
        )}

        {spec.kind === 'decaying' && (
          <>
            <Path when={anyTime}>
              All of
              <Signers
                signers={spec.signers}
                min={2}
                max={maximumWalletKeys}
                onChange={(signers) => onChange({ ...spec, signers })}
              />
              can spend
            </Path>
            <Path
              later
              when={
                <After>
                  <Wait
                    blocks={spec.waitBlocks}
                    onChange={(waitBlocks) => onChange({ ...spec, waitBlocks })}
                  />
                </After>
              }
            >
              Any {spec.signers.length - 1} of them can spend
            </Path>
          </>
        )}
      </ul>

      {problem && <Notice>{problem}</Notice>}
    </div>
  )
}

const sentenceClass = 'flex flex-wrap items-center gap-2 text-[16px] font-medium'

const anyTime = <span class="text-content-muted">any time</span>

// When a path that waits opens: the word in the accent colour, then how long.
function After({ children }: { children: ComponentChildren }) {
  return (
    <>
      <span class="text-accent-strong">after</span>
      {children}
    </>
  )
}

type PathProps = {
  later?: boolean // a path after the first, which "or" sets apart from the one before
  when?: ComponentChildren // absent for a policy of one path, which has no other to tell it from
  children: ComponentChildren
}

// One spend path: who signs, their words and fields wrapping together, and when it opens. The
// columns are the list's own, so every path's when starts on one line, and a wait counted in
// blocks wraps under its choice instead of crowding the signers.
function Path({ later = false, when, children }: PathProps) {
  return (
    <li class={spendPathItemClass}>
      {later && <SpendPathOr />}
      <div
        class={`${spendPathItemClass} items-center gap-y-3 px-5 py-4 ${groupClass}`}
        data-testid="policy-path"
      >
        <span class={`${sentenceClass} ${when ? '' : 'col-span-full'}`}>{children}</span>
        {when && <span class={`${sentenceClass} sm:max-w-[17rem]`}>{when}</span>}
      </div>
    </li>
  )
}

const stepClass = [
  `flex size-7 items-center justify-center text-[15px] font-semibold transition ${trackCornerClass}`,
  'not-disabled:hover:bg-content/10 disabled:cursor-not-allowed disabled:opacity-35',
].join(' ')

type StepperProps = { threshold: number; total: number; onChange: (next: number) => void }

function Stepper({ threshold, total, onChange }: StepperProps) {
  return (
    <span class={`inline-flex items-center ${trackClass}`}>
      <button
        type="button"
        aria-label="Fewer signatures"
        disabled={threshold <= 1}
        onClick={() => onChange(threshold - 1)}
        class={stepClass}
      >
        −
      </button>
      <span class="min-w-7 text-center font-mono text-[14px] tabular-nums">{threshold}</span>
      <button
        type="button"
        aria-label="More signatures"
        disabled={threshold >= total}
        onClick={() => onChange(threshold + 1)}
        class={stepClass}
      >
        +
      </button>
    </span>
  )
}

type SignersProps = {
  signers: string[]
  otherNames?: readonly string[] // the policy's keys that aren't in this list
  min: number
  max: number
  onChange: (next: string[]) => void
}

function Signers({ signers, otherNames = [], min, max, onChange }: SignersProps) {
  const names = [...otherNames, ...signers]

  return (
    <>
      {signers.map((name, index) => (
        <NameField
          key={index}
          label={`Signer ${index + 1}`}
          name={name}
          names={names}
          position={otherNames.length + index}
          onChange={(changed) =>
            onChange(signers.map((kept, position) => (position === index ? changed : kept)))
          }
          onRemove={
            signers.length > min
              ? () => onChange(signers.filter((_, position) => position !== index))
              : undefined
          }
        />
      ))}
      {signers.length < max && (
        <button
          type="button"
          aria-label="Add signer"
          title="Add signer"
          onClick={() => onChange([...signers, nextSignerName(names)])}
          class="flex size-8 items-center justify-center rounded-[7px] border border-dashed border-edge-strong text-content-muted transition-colors hover:border-content-faint hover:text-content"
        >
          <PlusIcon size={13} />
        </button>
      )}
    </>
  )
}

type NameFieldProps = {
  label: string
  name: string
  names: readonly string[] // every key of the policy, to tell a name used twice
  position: number
  onChange: (name: string) => void
  onRemove?: (() => void) | undefined
}

// Editable signer keyword chip set directly into the policy sentence.
function NameField({ label, name, names, position, onChange, onRemove }: NameFieldProps) {
  const invalid = keyNameProblem(names, position, name) !== null

  return (
    <span
      class={[
        'inline-flex h-8 items-center gap-1.5 rounded-[7px] border bg-keyword pl-2.5 text-[14px] font-semibold text-keyword-content transition-colors',
        invalid ? 'border-danger' : 'border-keyword-edge focus-within:border-accent',
      ].join(' ')}
    >
      <span
        aria-hidden="true"
        class={`size-1.5 shrink-0 rounded-full ${invalid ? 'bg-danger' : 'bg-keyword-dot'}`}
      />
      <input
        type="text"
        autocomplete="off"
        spellcheck={false}
        aria-label={label}
        aria-invalid={invalid}
        value={name}
        maxLength={maximumKeyNameLength}
        onInput={(event) => onChange(event.currentTarget.value)}
        class={`field-sizing-content h-full max-w-44 min-w-10 bg-transparent focus:outline-none ${onRemove ? 'pr-0.5' : 'pr-2.5'}`}
      />
      {onRemove && (
        <button
          type="button"
          aria-label={`Remove ${label.toLowerCase()}`}
          onClick={onRemove}
          class="mr-1 flex size-5 shrink-0 items-center justify-center rounded-full text-content-faint transition-colors hover:bg-content/10 hover:text-content"
        >
          <CloseIcon size={11} />
        </button>
      )}
    </span>
  )
}

const otherWait = 0

// Exact consensus block count first, with approximate wall-clock duration beside it.
const waitOptions = [
  ...waitChoices.map((choice) => ({
    value: choice.blocks,
    label: `${choice.blocks.toLocaleString('en-US')} blocks (~${choice.label})`,
  })),
  { value: otherWait, label: 'Other…' },
]

// How long a path waits: one of the usual spans, or a count of blocks, with what it comes to.
function Wait({ blocks, onChange }: { blocks: number; onChange: (next: number) => void }) {
  const [counting, setCounting] = useState(
    () => !waitChoices.some((choice) => choice.blocks === blocks),
  )
  const valid = blocks >= 1 && blocks <= maximumRelativeBlocks

  function pick(picked: number) {
    setCounting(picked === otherWait)

    if (picked !== otherWait) onChange(picked)
  }

  return (
    <>
      <Select
        label="Wait"
        options={waitOptions}
        selected={counting ? otherWait : blocks}
        onSelect={pick}
      />
      {counting && (
        <span class="flex flex-wrap items-center gap-2">
          <input
            type="text"
            inputMode="numeric"
            autocomplete="off"
            aria-label="Wait in blocks"
            aria-invalid={!valid}
            value={Number.isNaN(blocks) ? '' : String(blocks)}
            onInput={(event) => {
              const typed = event.currentTarget.value

              onChange(/^\d+$/.test(typed) ? Number(typed) : Number.NaN)
            }}
            class={`h-8 w-24 px-2.5 font-mono text-[14px] tabular-nums ${fieldClasses(!valid)}`}
          />
          <span class="text-[14px] text-content-muted">blocks</span>
          <span class="text-[13px] font-normal text-content-faint">
            {valid
              ? `(${describeBlockWait(blocks)})`
              : `(1 to ${maximumRelativeBlocks.toLocaleString('en-US')})`}
          </span>
        </span>
      )}
    </>
  )
}

const defaultNames = ['Alice', 'Bob', 'Carol', 'Dave', 'Erin', 'Frank', 'Grace', 'Heidi']

function nextSignerName(existing: readonly string[]): string {
  const unused = defaultNames.find((name) => !existing.includes(name))

  if (unused) return unused

  for (let index = existing.length + 1; index <= maximumWalletKeys + 5; index += 1) {
    const candidate = `Signer${index}`

    if (!existing.includes(candidate)) return candidate
  }

  return `Signer${existing.length + 1}`
}
