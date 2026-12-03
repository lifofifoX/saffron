import { Button } from '@saffron/ui'
import type { ComponentChild } from 'preact'
import { useMemo, useState } from 'preact/hooks'

// A long list draws this many rows first, so the popup still paints within its budget.
export const firstRowCount = 100

// A transaction's outputs in a site's window, which the site sizes, draw this many first, so a long
// list keeps no cost or warning, its own PSBT's or the next one's, far from Approve.
export const firstOutputCount = 10

// The rows to draw, and the button that draws the rest, so a cut list never looks complete. A
// list shown in place of another, under a new key, starts cut again.
export function useFirstRows<Row>(
  rows: readonly Row[],
  listKey = '',
  count = firstRowCount,
): {
  shown: readonly Row[]
  showAll: ComponentChild
} {
  const [expandedList, setExpandedList] = useState<string | null>(null)
  const expanded = expandedList === listKey
  const cut = !expanded && rows.length > count
  const shown = useMemo(() => (cut ? rows.slice(0, count) : rows), [cut, rows, count])

  if (!cut) return { shown, showAll: null }

  return {
    shown,
    showAll: (
      <Button variant="secondary" size="small" fullWidth onClick={() => setExpandedList(listKey)}>
        Show all {rows.length.toLocaleString('en-US')}
      </Button>
    ),
  }
}
