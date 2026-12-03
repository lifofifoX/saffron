import { ArrowDownIcon, ArrowUpIcon, SwapIcon } from '@saffron/ui'
import type { ActivityDirection } from '../../../format/activity'

const directionIcons = {
  received: ArrowDownIcon,
  sent: ArrowUpIcon,
  moved: SwapIcon,
}

const markSizes = {
  row: { box: 'size-9', icon: 16 },
  heading: { box: 'size-11', icon: 20 },
}

type ActivityMarkProps = {
  direction: ActivityDirection
  size?: keyof typeof markSizes
}

// The circle for what a transaction did, as its row and its sheet show it: green for money in,
// each on a hairline of its own colour.
export function ActivityMark({ direction, size = 'row' }: ActivityMarkProps) {
  const DirectionIcon = directionIcons[direction]
  const { box, icon } = markSizes[size]

  return (
    <span
      class={[
        'flex shrink-0 items-center justify-center rounded-full ring-1 ring-inset',
        box,
        direction === 'received'
          ? 'bg-success/15 text-success ring-success/25'
          : 'bg-content/8 text-content ring-edge',
      ].join(' ')}
      aria-hidden="true"
    >
      <DirectionIcon size={icon} />
    </span>
  )
}
