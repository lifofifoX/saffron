import { CheckIcon, SortIcon } from '@saffron/ui'
import { Menu } from './menu'

type SortMenuProps<Sort extends string> = {
  label: string
  sorts: readonly Sort[]
  labels: Record<Sort, string>
  sort: Sort
  onSort: (sort: Sort) => void
}

// The order of a list: one icon, with the orders in its menu and a check by the one in use.
export function SortMenu<Sort extends string>({
  label,
  sorts,
  labels,
  sort,
  onSort,
}: SortMenuProps<Sort>) {
  return (
    <span class="-mr-2">
      <Menu
        label={label}
        icon={<SortIcon size={16} />}
        items={sorts.map((option) => ({
          label: labels[option],
          icon: option === sort ? <CheckIcon size={14} /> : <span class="block w-3.5" />,
          onSelect: () => onSort(option),
        }))}
      />
    </span>
  )
}
