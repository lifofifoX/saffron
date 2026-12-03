import type { BuildNetwork } from './default-endpoints'
import { createEsploraClient } from './esplora'
import { defaultTimeoutMilliseconds, type Fetcher } from './http'
import { createOrdClient, type OrdStatus } from './ord'
import { StaleTipError } from './stale-tip'

export type ChainEndpoints = {
  esploraUrl: string
  ordUrl: string
}

export type EndpointProblem =
  | { kind: 'esplora-unreachable'; message: string }
  | { kind: 'esplora-without-bulk-routes'; message: string }
  | { kind: 'esplora-stale'; message: string }
  | { kind: 'ord-unreachable'; message: string }
  | { kind: 'wrong-network'; expected: string; actual: string }
  | { kind: 'missing-inscription-index' }
  | { kind: 'missing-sat-index' }
  | { kind: 'ord-behind'; blocksBehind: number }
  | { kind: 'esplora-behind'; blocksBehind: number }

export type EndpointHealth = {
  esploraHeight: number | null
  ordHeight: number | null
  problems: EndpointProblem[]
}

// Mempool's electrs reads the spends of any txid in bulk, even one it doesn't index, and the
// history of a list of addresses, even an empty one. Other Esplora servers have neither route.
const genesisOutpoint = '4a5e1e4baab89f3a32518a88c31bc87f618f76673e2cc77ab2127b7afdeda33b:0'

export async function checkEndpointHealth(
  endpoints: ChainEndpoints,
  expectedNetwork: BuildNetwork,
  fetcher?: Fetcher,
): Promise<EndpointHealth> {
  // One attempt, so a stalled server is reported after one timeout instead of three.
  const esploraClient = createEsploraClient(
    endpoints.esploraUrl,
    fetcher,
    defaultTimeoutMilliseconds,
    [],
  )
  const [esplora, spends, histories, ord] = await Promise.allSettled([
    esploraClient.tip(expectedNetwork),
    esploraClient.outputSpenders([genesisOutpoint]),
    esploraClient.addressesTransactions([]),
    createOrdClient(endpoints.ordUrl, fetcher).status(),
  ])
  const bulk = [spends, histories].find((answer) => answer.status === 'rejected')
  // A stale tip is still the server's answer, so its height is held against ord's as well.
  const stale =
    esplora.status === 'rejected' && esplora.reason instanceof StaleTipError ? esplora.reason : null
  const problems: EndpointProblem[] = []

  if (esplora.status === 'rejected' && !stale) {
    problems.push({ kind: 'esplora-unreachable', message: errorMessage(esplora.reason) })
  } else if (bulk) {
    problems.push({ kind: 'esplora-without-bulk-routes', message: errorMessage(bulk.reason) })
  }

  if (stale) problems.push({ kind: 'esplora-stale', message: stale.message })

  if (ord.status === 'rejected') {
    problems.push({ kind: 'ord-unreachable', message: errorMessage(ord.reason) })
  }

  const esploraHeight =
    esplora.status === 'fulfilled' ? esplora.value.height : (stale?.tip.height ?? null)
  const ordStatus = ord.status === 'fulfilled' ? ord.value : null

  if (ordStatus) problems.push(...ordProblems(ordStatus, expectedNetwork, esploraHeight))

  return { esploraHeight, ordHeight: ordStatus?.height ?? null, problems }
}

function ordProblems(
  status: OrdStatus,
  expectedNetwork: string,
  esploraHeight: number | null,
): EndpointProblem[] {
  const problems: EndpointProblem[] = []

  if (status.chain !== expectedNetwork) {
    problems.push({ kind: 'wrong-network', expected: expectedNetwork, actual: status.chain })
  }

  if (!status.inscriptionIndex) problems.push({ kind: 'missing-inscription-index' })
  if (!status.satIndex) problems.push({ kind: 'missing-sat-index' })

  if (esploraHeight === null) return problems

  const blocksBehind = esploraHeight - (status.height ?? -1)

  // The two heights are read at the same time, so a block found in between
  // can put either one a block ahead. A larger gap in either direction can
  // also mean the two servers are on different networks.
  if (blocksBehind > 1) problems.push({ kind: 'ord-behind', blocksBehind })
  if (blocksBehind < -1) problems.push({ kind: 'esplora-behind', blocksBehind: -blocksBehind })

  return problems
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
