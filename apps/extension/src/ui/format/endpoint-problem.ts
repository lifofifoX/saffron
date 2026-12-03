import type { EndpointProblem } from '@saffron/chain'

export function describeEndpointProblem(problem: EndpointProblem): string {
  switch (problem.kind) {
    case 'esplora-unreachable':
      return `Esplora is unreachable (${problem.message})`
    case 'esplora-without-bulk-routes':
      return `Esplora isn't mempool's electrs (${problem.message})`
    case 'esplora-stale':
      return problem.message
    case 'ord-unreachable':
      return `ord is unreachable (${problem.message})`
    case 'wrong-network':
      return `ord is on another network (${problem.actual})`
    case 'missing-inscription-index':
      return 'ord is running with --no-index-inscriptions'
    case 'missing-sat-index':
      return 'ord is running without --index-sats'
    case 'ord-behind':
      return `ord is ${blocks(problem.blocksBehind)} behind Esplora`
    case 'esplora-behind':
      return `Esplora is ${blocks(problem.blocksBehind)} behind ord`
  }
}

function blocks(count: number): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? 'block' : 'blocks'}`
}
