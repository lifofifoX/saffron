// What a node's reject reason means for the person sending. Checked in order: the first match wins.
const rejections: readonly [RegExp, string][] = [
  [
    /insufficient fee/i,
    "This replaces a transaction that's waiting, but doesn't pay enough more than it. Choose a higher fee.",
  ],
  [
    /mempool min fee not met/i,
    'The network is busy and needs a higher fee rate than this one. Choose a higher fee.',
  ],
  [
    /min relay fee not met/i,
    'The fee rate is below the lowest one nodes pass on. Choose a higher fee.',
  ],
  [/missingorspent|missing-inputs|inputs-spent/i, 'One of these coins was already spent.'],
  [
    /txn-mempool-conflict/i,
    'One of these coins is already in a waiting transaction that this one may not replace.',
  ],
  [/non-BIP68-final/i, "A coin's timelock hasn't passed yet."],
  [/non-final/i, "This transaction's timelock hasn't been reached yet."],
  [/premature-spend-of-coinbase/i, 'A mined coin needs 100 confirmations before it can be spent.'],
  [
    /too-long-mempool-chain/i,
    'Too many unconfirmed transactions come before this one. Wait for a confirmation.',
  ],
  [/max-fee-exceeded|absurdly-high-fee/i, 'The fee is higher than the node accepts.'],
  [/dust/i, 'An output is too small for nodes to pass on.'],
  [/script-verify-flag-failed/i, 'The node refused a signature or script in this transaction.'],
]

export function rejectionMessage(reason: string): string | null {
  return rejections.find(([pattern]) => pattern.test(reason))?.[1] ?? null
}
