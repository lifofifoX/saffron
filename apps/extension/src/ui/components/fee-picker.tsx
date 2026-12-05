import type { FeeOptions } from '@saffron/chain'
import { feeRateRange } from '@saffron/core'
import {
  choiceClasses,
  fieldClasses,
  Notice,
  PencilIcon,
  segmentClass,
  segmentRaisedClass,
  segmentTrackClass,
  trackClass,
} from '@saffron/ui'
import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { parseFeeRate, stepFeeRate } from '../format/fee-rate'
import { errorMessage, snapshotSyncedAt } from '../stores/app'
import { estimateFees, recentFeeOptions } from '../stores/fee-estimates'
import { defaultFeeChoice, type FeeChoice } from '../stores/send-draft'

const speedLabels = { slow: 'Slow', normal: 'Normal', fast: 'Fast', custom: 'Custom' } as const
const speeds = Object.keys(speedLabels) as FeeChoice['speed'][]

export const customRateAdvice = 'Choose Custom to set a fee rate.'

type FeePickerProps = {
  initial?: FeeChoice
  inlineCustom?: boolean
  withoutEstimates?: string // what to do when no rate can be estimated
  ratesNote?: string | null // what the rates shown are, where they aren't what the spend pays
  onRateChange: (rate: number | null) => void
  onChoiceChange?: (choice: FeeChoice) => void
}

export function FeePicker({
  initial = defaultFeeChoice,
  inlineCustom = false,
  withoutEstimates = customRateAdvice,
  ratesNote = null,
  onRateChange,
  onChoiceChange,
}: FeePickerProps) {
  const [options, setOptions] = useState<FeeOptions | null>(recentFeeOptions)
  const [choice, setChoice] = useState(initial)
  // Keep the choice from before an inline edit so Escape can restore it. The form and its
  // session draft follow the visible rate while editing, including an empty or invalid field.
  const [edit, setEdit] = useState<string | null>(() =>
    inlineCustom && initial.speed === 'custom' && parseFeeRate(initial.customRate) === null
      ? initial.customRate
      : null,
  )
  const [error, setError] = useState<string | null>(null)
  const customInput = useRef<HTMLInputElement>(null)
  const customButton = useRef<HTMLButtonElement>(null)
  const focusButton = useRef(false)
  const customRateErrorId = useId()
  const syncedAt = snapshotSyncedAt.value
  const speed = edit !== null ? 'custom' : choice.speed
  const customRate = edit ?? choice.customRate
  const parsedCustomRate = parseFeeRate(customRate)
  const rate = speed === 'custom' ? parsedCustomRate : (options?.[speed] ?? null)
  const showsField = inlineCustom ? edit !== null : speed === 'custom'
  const invalid =
    speed === 'custom' && parsedCustomRate === null && (inlineCustom || customRate.trim() !== '')

  useLayoutEffect(() => {
    let active = true

    estimateFees()
      .then((estimates) => {
        if (!active) return

        setOptions(estimates)
        setError(null)
      })
      .catch((caught) => {
        if (!active) return

        setOptions(null)
        setError(errorMessage(caught))
      })

    return () => {
      active = false
    }
  }, [syncedAt])

  useLayoutEffect(() => {
    onChoiceChange?.({ speed, customRate })
  }, [speed, customRate])

  useLayoutEffect(() => {
    onRateChange(rate)
  }, [rate])

  useLayoutEffect(() => {
    if (showsField) {
      customInput.current?.focus()
      if (inlineCustom) customInput.current?.select()
    } else if (focusButton.current) {
      customButton.current?.focus()
      focusButton.current = false
    }
  }, [showsField])

  function select(next: FeeChoice['speed']) {
    if (inlineCustom && next === 'custom') {
      const selectedRate = choice.speed === 'custom' ? null : options?.[choice.speed]
      setEdit(choice.customRate || (selectedRate == null ? '' : String(selectedRate)))
      return
    }

    setEdit(null)
    setChoice((current) => ({ ...current, speed: next }))
  }

  function changeRate(value: string) {
    if (inlineCustom) setEdit(value)
    else setChoice({ speed: 'custom', customRate: value })
  }

  function finishEdit(fromKeyboard: boolean) {
    if (edit === null || parsedCustomRate === null) return

    focusButton.current = fromKeyboard
    setChoice({ speed: 'custom', customRate: edit.trim() })
    setEdit(null)
  }

  function rateKey(event: KeyboardEvent) {
    if (inlineCustom && (event.key === 'Enter' || event.key === 'Escape')) {
      event.preventDefault()
      event.stopPropagation()

      if (event.key === 'Enter') finishEdit(true)
      else {
        focusButton.current = true
        setEdit(null)
      }
      return
    }

    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return

    event.preventDefault()
    changeRate(
      stepFeeRate(customRate, event.key === 'ArrowUp' ? 1 : -1, event.shiftKey, options?.normal),
    )
  }

  const rateField = showsField && (
    <div
      class={
        inlineCustom
          ? `flex h-11 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 ${segmentRaisedClass} ${invalid ? 'border-danger!' : 'focus-within:border-content-muted!'}`
          : 'relative flex items-center'
      }
    >
      <input
        type="text"
        inputMode="decimal"
        aria-label="Custom fee rate in sat/vB"
        aria-invalid={invalid}
        aria-describedby={invalid ? customRateErrorId : undefined}
        placeholder={options ? String(options.normal) : undefined}
        value={customRate}
        ref={customInput}
        onInput={(event) => changeRate(event.currentTarget.value)}
        onKeyDown={rateKey}
        onBlur={() => finishEdit(false)}
        class={
          inlineCustom
            ? 'w-full min-w-0 bg-transparent px-1 text-center text-sm font-semibold text-content tabular-nums outline-none'
            : `h-10 w-full pr-16 pl-3 text-sm tabular-nums placeholder:text-content-muted ${fieldClasses(invalid)}`
        }
      />
      <span
        class={
          inlineCustom
            ? 'text-[11px] text-content-muted'
            : 'pointer-events-none absolute right-3 text-xs text-content-muted'
        }
      >
        sat/vB
      </span>
    </div>
  )

  return (
    <fieldset class="min-w-0 flex flex-col gap-1.5">
      <legend class="mb-1.5 text-xs font-medium text-content-muted">
        Network fee{options && !options.estimated && ' (estimates unavailable)'}
      </legend>
      <div class={inlineCustom ? segmentTrackClass : `grid grid-cols-4 ${trackClass}`}>
        {speeds.map((option) => {
          const custom = option === 'custom'
          if (custom && inlineCustom && showsField) return rateField

          const selected = option === speed
          const optionRate = custom ? parsedCustomRate : options?.[option]
          const description =
            optionRate != null ? `${optionRate} sat/vB` : custom ? null : error ? '–' : '…'

          return (
            <button
              key={option}
              ref={custom ? customButton : null}
              type="button"
              aria-pressed={selected}
              onClick={() => select(option)}
              class={
                inlineCustom
                  ? `${segmentClass} h-11! min-w-0 flex-1 flex-col gap-0.5! ${choiceClasses(selected)}`
                  : `flex h-11 flex-col items-center justify-center gap-0.5 text-[13px] font-medium ${choiceClasses(selected)}`
              }
            >
              <span>{speedLabels[option]}</span>
              <span
                class="max-w-full truncate text-[11px] font-normal text-content-muted tabular-nums"
                title={description ?? undefined}
              >
                {description ?? (inlineCustom ? <PencilIcon size={12} /> : 'Your rate')}
              </span>
            </button>
          )
        })}
      </div>
      {!inlineCustom && rateField}
      {invalid && (
        <p id={customRateErrorId} class="text-xs text-danger">
          {feeRateRange}
        </p>
      )}
      {error && (
        <Notice>
          Couldn't estimate fees ({error}). {withoutEstimates}
        </Notice>
      )}
      {ratesNote && !error && (
        <p class="text-xs text-content-muted" data-testid="rates-note">
          {ratesNote}
        </p>
      )}
    </fieldset>
  )
}
