type ListedTransaction = {
  txid: string
  status: { confirmed: boolean; block_height?: number | undefined }
}

// Electrs's --rest-default-max-mempool-txs and --rest-default-chain-txs-per-page.
const defaultPageSize = 50
const defaultChainPageSize = 25
const addressRoute = /^\/address\/([^/]+)\/txs(\/chain(?:\/([0-9a-f]{64}))?)?$/

// Like mempool's electrs, the history routes Saffron reads: an address's (`address/:address/txs`),
// its chain's alone (`address/:address/txs/chain`, after `:txid` when the path names one) and
// several addresses' merged (a POST to `addresses/txs`, of up to 300). `historyOf` gives the
// mempool's transactions, the unconfirmed ones in the order they arrived, and the chain's, the
// confirmed ones, a block's in the order given. One listed as both is in both, as for a moment
// after each block, when electrs has indexed the block and not yet updated its mempool. Null for
// any other route.
export function historyResponse(
  url: string,
  init: RequestInit | undefined,
  historyOf: (addresses: string[]) => ListedTransaction[],
): Response | null {
  const { pathname, searchParams } = new URL(url)

  if (pathname === '/addresses/txs' && init?.method === 'POST') {
    const addresses = JSON.parse(String(init.body)) as string[]

    if (addresses.length > 300) return new Response('body too long', { status: 422 })

    return historyPage(historyOf(addresses), searchParams)
  }

  const [, address, chainOnly, after] = addressRoute.exec(pathname) ?? []

  if (address === undefined) return null

  const history = historyOf([address])

  if (!chainOnly) return historyPage(history, searchParams)

  const chain = chainOf(history)
  const size = pageSizeOf(searchParams, defaultChainPageSize)

  if (after === undefined) return Response.json(chain.slice(0, size))

  // After a txid the chain doesn't hold, electrs lists nothing.
  return Response.json(chain.slice(positionAfter(chain, after) ?? chain.length).slice(0, size))
}

// `max_txs` transactions after `after_txid`, which electrs looks for in the mempool first, then in
// the chain, and refuses when it is in neither. After the mempool's rest comes the chain from the
// top. With no rest, the chain goes on after the txid, which is nothing when only the mempool
// holds it.
function historyPage(history: ListedTransaction[], query: URLSearchParams): Response {
  const size = pageSizeOf(query, defaultPageSize)
  const after = query.get('after_txid')
  const mempool = history.filter(({ status }) => !status.confirmed)
  const chain = chainOf(history)

  if (after === null) return Response.json([...mempool, ...chain].slice(0, size))

  const inMempool = positionAfter(mempool, after)
  const inChain = positionAfter(chain, after)

  if (inMempool === null && inChain === null) {
    return new Response('after_txid not found', { status: 422 })
  }

  const rest = inMempool === null ? [] : mempool.slice(inMempool)
  const chainPart = rest.length > 0 ? chain : chain.slice(inChain ?? chain.length)

  return Response.json([...rest, ...chainPart].slice(0, size))
}

function chainOf(history: ListedTransaction[]): ListedTransaction[] {
  return history
    .filter(({ status }) => status.confirmed)
    .sort((first, second) => (second.status.block_height ?? 0) - (first.status.block_height ?? 0))
}

// Where the list goes on past the txid, or null when the list doesn't hold it.
function positionAfter(list: ListedTransaction[], txid: string): number | null {
  const position = list.findIndex((transaction) => transaction.txid === txid)

  return position === -1 ? null : position + 1
}

function pageSizeOf(query: URLSearchParams, fallback: number): number {
  return Number(query.get('max_txs') ?? fallback)
}
