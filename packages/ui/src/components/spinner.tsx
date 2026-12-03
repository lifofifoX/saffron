const sizeClasses = {
  small: 'size-3 border-[1.5px]',
  medium: 'size-4 border-2',
}

// A ring that turns while something is under way, in the colour of the text around it. With
// reduced motion it stands still, an open ring.
export function Spinner({ size = 'medium' }: { size?: keyof typeof sizeClasses }) {
  return (
    <span
      aria-hidden="true"
      class={`shrink-0 rounded-full border-current border-r-transparent motion-safe:animate-spin ${sizeClasses[size]}`}
    />
  )
}
