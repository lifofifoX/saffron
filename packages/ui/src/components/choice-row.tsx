import { choiceClasses, trackClass } from './choice-classes'

// More than four choices wrap into rows of three.
const columnClasses: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-2',
  3: 'grid-cols-3',
  4: 'grid-cols-4',
}

type ChoiceRowProps<Value> = {
  choices: { value: Value; label: string }[]
  selected: Value
  label?: string
  size?: 'small' | 'medium' // small sits beside a label, at the width of its choices
  onSelect: (value: Value) => void
}

// A row of choices shares its track's width evenly, and a label may be a name the user wrote, such
// as a recovery phrase's. One too long for its share wraps inside its button: spilled over the
// next one, a press on its text would pick the other choice.
export function ChoiceRow<Value extends string | number | null>({
  choices,
  selected,
  label,
  size = 'medium',
  onSelect,
}: ChoiceRowProps<Value>) {
  const layout =
    size === 'small' ? 'inline-flex' : `grid ${columnClasses[choices.length] ?? 'grid-cols-3'}`

  return (
    <fieldset class={`min-w-0 ${trackClass} ${layout}`} aria-label={label}>
      {choices.map((choice) => (
        <button
          key={choice.label}
          type="button"
          aria-pressed={choice.value === selected}
          onClick={() => onSelect(choice.value)}
          class={[
            'min-w-0 font-medium',
            size === 'small'
              ? 'h-6 px-2.5 text-xs whitespace-nowrap'
              : 'min-h-8 px-2 py-1 text-[13px] leading-snug break-words',
            choiceClasses(choice.value === selected),
          ].join(' ')}
        >
          {choice.label}
        </button>
      ))}
    </fieldset>
  )
}
