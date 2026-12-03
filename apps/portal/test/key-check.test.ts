import { beforeAll, describe, expect, it, vi } from 'vitest'
import { checkSlotKey } from '../src/setup/key-check'
import { sampleKeys } from '../src/setup/sample-keys'
import { loadEngine } from './engine'

vi.mock('../src/engine/engine-client', () => import('./engine-client-in-process'))

beforeAll(loadEngine)

describe('a key for a slot', () => {
  const [hot = '', cold = ''] = sampleKeys(2, 'regtest')
  const filled = [{ label: 'Hot', key: hot }]

  it('names the slot that already holds it, and says why Saffron gave it again', async () => {
    await expect(checkSlotKey(hot, 'saffron', filled, 'regtest')).rejects.toThrow(
      'Saffron gave the key already in Hot: it shares one key per recovery phrase. For a Ledger, choose Use a Ledger.',
    )
  })

  it('knows the key under another origin', async () => {
    const otherOrigin = hot.replace(/^\[[0-9a-f]{8}/, '[00000000')

    await expect(checkSlotKey(otherOrigin, 'pasted', filled, 'regtest')).rejects.toThrow(
      'This key is already in Hot. Each slot needs a different key.',
    )
  })

  it('takes a key no slot holds', async () => {
    await expect(checkSlotKey(cold, 'ledger', filled, 'regtest')).resolves.toBeUndefined()
  })
})
