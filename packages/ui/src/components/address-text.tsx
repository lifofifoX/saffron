// Groups of four characters are easier to check against another copy. The groups
// are spaced with margins, so the text and a copied selection stay one address.
// The two groups at each end stand out, so an address is known at a glance. A lookalike
// made to match those ends is Send's recipient check to catch.
const emphasizedGroups = 2

export function AddressText({ address, testId }: { address: string; testId?: string }) {
  return <GroupedText text={address} emphasizesEnds testId={testId} />
}

// An inscription's ID in full, grouped the same way, but with no part standing out. Where someone
// else chose the inscription, a few characters won't do: one can be made whose ID starts and ends
// as another's does, and nothing behind an ID catches a lookalike as Send's check does an address.
export function InscriptionIdText({ id, testId }: { id: string; testId?: string }) {
  return <GroupedText text={id} emphasizesEnds={false} testId={testId} />
}

type GroupedTextProps = { text: string; emphasizesEnds: boolean; testId: string | undefined }

function GroupedText({ text, emphasizesEnds, testId }: GroupedTextProps) {
  const groups = groupsOf(text)

  return (
    <span class="font-mono text-[13px] leading-relaxed" data-testid={testId}>
      {groups.map((group, position) => {
        const atAnEnd = position < emphasizedGroups || position >= groups.length - emphasizedGroups
        const emphasized = emphasizesEnds && atAnEnd

        return (
          <span
            key={`${position}-${group}`}
            class={`mr-[0.6ch] inline-block last:mr-0 ${groupClass(emphasized, emphasizesEnds)}`}
          >
            {group}
          </span>
        )
      })}
    </span>
  )
}

// How the part of a value to check stands out, and how the rest steps back from it.
export const emphasizedClass = 'font-semibold text-content'
export const steppedBackClass = 'text-content-muted'

function groupClass(emphasized: boolean, emphasizesEnds: boolean): string {
  if (emphasized) return emphasizedClass

  return emphasizesEnds ? steppedBackClass : 'text-content'
}

function groupsOf(text: string): string[] {
  return text.match(/.{1,4}/g) ?? []
}
