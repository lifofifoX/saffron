// How every text field looks: sunk into its surface, with an edge that turns the muted text colour
// on focus, or red with an error.
export function fieldClasses(error: boolean): string {
  return [
    'sunk rounded-control border transition-colors focus:outline-none',
    error ? 'border-danger' : 'border-edge focus:border-content-muted',
  ].join(' ')
}
