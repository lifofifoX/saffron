// The homepage's five example wallets: the formatted policy with clause spans for hover tracing,
// and who it lets spend after how many blocks.

type ExampleWallet = {
  id: string
  name: string
  summary: string
  policy: string
  paths: { who: string; after: number }[]
}

const year = 52560
const month = 4320

function key(name: string): string {
  return `pk(<b>${name}</b>)`
}

function older(blocks: number): string {
  return `<i>older(${blocks})</i>`
}

function clause(pathIndex: number, body: string): string {
  return `<span class="clause" data-path="${pathIndex}">${body}</span>`
}

export const exampleWallets: ExampleWallet[] = [
  {
    id: 'multisig',
    name: 'Multisig',
    summary: '2-of-3 · Taproot',
    policy: clause(0, `thresh(2,\n  ${key('Alice')},\n  ${key('Bob')},\n  ${key('Carol')}\n)`),
    paths: [{ who: 'Any two of Alice, Bob and Carol', after: 0 }],
  },
  {
    id: 'inheritance',
    name: 'Inheritance',
    summary: '2 paths · Timelocked',
    policy: `or(\n  ${clause(0, key('Owner'))},\n  ${clause(1, `and(${key('Heir')}, ${older(year)})`)}\n)`,
    paths: [
      { who: 'Owner', after: 0 },
      { who: 'Heir', after: year },
    ],
  },
  {
    id: 'recovery',
    name: 'Recovery vault',
    summary: '2 paths · 2-of-3 backup',
    policy: `or(\n  ${clause(0, key('Owner'))},\n  ${clause(1, `and(\n    thresh(2, ${key('Alice')}, ${key('Bob')}, ${key('Carol')}),\n    ${older(year)}\n  )`)}\n)`,
    paths: [
      { who: 'Owner', after: 0 },
      { who: 'Any two of Alice, Bob and Carol', after: year },
    ],
  },
  {
    id: 'decaying',
    name: 'Decaying multisig',
    summary: '3-of-3 → 2-of-3',
    policy: `thresh(3,\n  ${clause(0, `${key('Alice')}, ${key('Bob')}, ${key('Carol')}`)},\n  ${clause(1, older(year))}\n)`,
    paths: [
      { who: 'Alice, Bob and Carol together', after: 0 },
      { who: 'Any two of them', after: year },
    ],
  },
  {
    id: 'custom',
    name: 'Custom',
    summary: '3 paths · Tiered locks',
    policy: `or(\n  ${clause(0, `and(${key('Alice')}, ${key('Bob')})`)},\n  or(\n    ${clause(1, `and(${key('Carol')}, ${older(month)})`)},\n    ${clause(2, `and(${key('Recovery')}, ${older(year)})`)}\n  )\n)`,
    paths: [
      { who: 'Alice and Bob together', after: 0 },
      { who: 'Carol', after: month },
      { who: 'Recovery', after: year },
    ],
  },
]

function some(number: number, unit: string): string {
  return `${number} ${unit}${number === 1 ? '' : 's'}`
}

// How long a count of blocks takes, at ten minutes a block.
export function roughly(blocks: number): string {
  const days = blocks / 144

  if (days < 1) return `about ${some(Math.round(blocks / 6), 'hour')}`
  if (days < 60) return `about ${some(Math.round(days), 'day')}`

  const months = Math.round(days / 30.44)

  if (months < 12) return `about ${some(months, 'month')}`

  const years = some(Math.floor(months / 12), 'year')

  if (months % 12 === 0) return `about ${years}`

  return `about ${years} and ${some(months % 12, 'month')}`
}
