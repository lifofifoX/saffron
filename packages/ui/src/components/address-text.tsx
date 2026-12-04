// Groups of four characters are easier to check against another copy. The groups
// are spaced with margins, so the text and a copied selection stay one address.
// The two groups at each end stand out, so an address is known at a glance. A lookalike
// made to match those ends is Send's recipient check to catch.
const emphasizedGroups = 2

export function AddressText({
  address,
  compact = false,
  testId,
}: {
  address: string
  compact?: boolean
  testId?: string
}) {
  const groups = groupsOf(address)

  return (
    <span
      class={`font-mono ${compact ? 'text-[11.5px] leading-normal' : 'text-[13px] leading-relaxed'}`}
      data-testid={testId}
    >
      {groups.map((group, position) => {
        const emphasized =
          position < emphasizedGroups || position >= groups.length - emphasizedGroups

        return (
          <span
            key={`${position}-${group}`}
            class={`mr-[0.6ch] inline-block last:mr-0 ${emphasized ? emphasizedClass : steppedBackClass}`}
          >
            {group}
          </span>
        )
      })}
    </span>
  )
}

// An inscription's ID in full, continuous with no spaces and with no part standing out. Where
// someone else chose the inscription, a few characters won't do: one can be made whose ID starts
// and ends as another's does, and nothing behind an ID catches a lookalike as Send's check does an
// address.
export function InscriptionIdText({
  id,
  compact = false,
  testId,
}: {
  id: string
  compact?: boolean
  testId?: string
}) {
  return (
    <span
      class={`break-all font-mono ${compact ? 'text-[11px] leading-[1.45] text-content-faint' : 'text-xs leading-relaxed text-content-muted'}`}
      data-testid={testId}
    >
      {id}
    </span>
  )
}

// How the part of a value to check stands out, and how the rest steps back from it.
export const emphasizedClass = 'font-semibold text-content'
export const steppedBackClass = 'text-content-muted'

function groupsOf(text: string): string[] {
  return text.match(/.{1,4}/g) ?? []
}
