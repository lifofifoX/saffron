import { verifyMemberProof } from '@saffron/core'
import { expect, it, vi } from 'vitest'
import { foldEvents, type WalletEvent } from '../src/events/wallet-events'
import { posted, statementWallet } from './posted-events'
import { accountKey } from './wallet-fixtures'

vi.mock('@saffron/core', async (importOriginal) => {
  const original = await importOriginal<typeof import('@saffron/core')>()

  return { ...original, verifyMemberProof: vi.fn(original.verifyMemberProof) }
})

it('checks each claim once, however often the events fold again', () => {
  const log = posted([
    {
      kind: 'setup',
      name: 'Family',
      network: 'regtest',
      context: 'tr',
      text: 'thresh(2,pk(Alice),pk(Bob),pk(Carol))',
      keyNames: null,
      createdAtHeight: 100,
    },
    { kind: 'key', slot: 0, key: accountKey(0), source: 'pasted' },
    { kind: 'member', slot: 0, signature: 'junk' },
    { kind: 'member', slot: 0, signature: 'junk again' },
  ] satisfies WalletEvent[])
  const later = posted([{ kind: 'member', slot: 0, signature: 'junk' }], 'O'.repeat(22))

  foldEvents(log, statementWallet)
  foldEvents([...log, ...later], statementWallet)

  expect(verifyMemberProof).toHaveBeenCalledTimes(2)
})
