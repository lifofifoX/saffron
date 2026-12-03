import { describe, expect, it } from 'vitest'
import type { ProposalStatus } from '../src/spend/proposal-views'
import { vaultInitials } from '../src/ui/components/keywords'
import { filterProposals } from '../src/ui/wallet/proposals-section'

function proposalWithStatus(id: string, status: ProposalStatus) {
  return { id, status }
}

describe('vaultInitials', () => {
  it('takes the first letters of the first two words, or the first two letters of one word', () => {
    expect(vaultInitials('Treasury')).toBe('TR')
    expect(vaultInitials('Cold Storage Vault')).toBe('CS')
    expect(vaultInitials('  family   trust ')).toBe('FT')
    expect(vaultInitials('X')).toBe('X')
    expect(vaultInitials('')).toBe('W')
  })
})

describe('filterProposals', () => {
  const collecting = proposalWithStatus('1', { kind: 'collecting' })
  const ready = proposalWithStatus('2', { kind: 'ready' })
  const mempool = proposalWithStatus('3', { kind: 'mempool' })
  const confirmed = proposalWithStatus('4', { kind: 'confirmed', blockHeight: 891_420 })
  const cancelled = proposalWithStatus('5', { kind: 'cancelled' })
  const all = [collecting, ready, mempool, confirmed, cancelled]

  it('splits proposals cleanly across inline filter tabs', () => {
    expect(filterProposals(all, 'all')).toEqual(all)
    expect(filterProposals(all, 'needs-signature')).toEqual([collecting])
    expect(filterProposals(all, 'ready')).toEqual([ready])
    expect(filterProposals(all, 'history')).toEqual([mempool, confirmed, cancelled])
  })
})
