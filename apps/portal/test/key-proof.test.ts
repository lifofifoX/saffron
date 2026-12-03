import {
  type MemberStatement,
  miniscriptAccountPath,
  networks,
  privateKeysAt,
  verifySlotProof,
} from '@saffron/core'
import { Transaction } from '@scure/btc-signer'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { extendedKeyOf } from '../src/setup/key-expression'
import type { BuiltWallet } from '../src/setup/wallet-setup'
import { proofPsbtFile, proveWithPsbt } from '../src/signers/file-signer'
import { loadEngine } from './engine'
import { accountKey, network, seed, testWallet } from './wallet-fixtures'

vi.mock('../src/engine/engine-client', () => import('./engine-client-in-process'))

beforeAll(loadEngine)

const statement: MemberStatement = {
  portal: 'https://portal.test',
  walletId: 'AAAAAAAAAAAAAAAAAAAAAA',
  author: 'BBBBBBBBBBBBBBBBBBBBBB',
  slot: 0,
}

// The PSBT the portal hands out, signed as the member's own wallet would, with the key at the
// wallet's first receive address, and whether its proof holds at this portal.
async function proves(
  text: string,
  context: 'tr' | 'wsh',
  account: number,
  portal = statement.portal,
): Promise<boolean> {
  const keys = [accountKey(0), accountKey(1)]
  const { analysis, lanes } = testWallet(text, keys, context)
  const wallet = {
    analysis,
    addresses: { ordinals: lanes.receive[0]?.address ?? '', payment: '' },
  } as BuiltWallet
  const key = keys[account] ?? ''
  const proved = { ...statement, slot: account }
  const file = await proofPsbtFile(wallet, 'Vault', network, key, proved)
  const psbt = Transaction.fromPSBT(file.contents as Uint8Array, { allowUnknownOutputs: true })
  const [privateKey] = privateKeysAt(seed, [
    `${miniscriptAccountPath(networks.regtest, account)}/0/0`,
  ]).values()

  psbt.signIdx(privateKey as Uint8Array, 0)

  const event = proveWithPsbt(network, key, proved, psbt.toPSBT())

  expect(file.fileName).toBe(`vault-proof-${account}.psbt`)

  return (
    'proof' in event &&
    verifySlotProof({ ...proved, portal }, event.proof, extendedKeyOf(key), networks.regtest)
  )
}

describe('proving a key with a PSBT file', () => {
  it('proves a SegWit v0 key', async () => {
    expect(await proves('wsh(multi(2,@0/**,@1/**))', 'wsh', 1)).toBe(true)
  })

  it("proves Taproot's internal key on the key path, and a key in a leaf", async () => {
    expect(await proves('tr(@0/**,pk(@1/**))', 'tr', 0)).toBe(true)
    expect(await proves('tr(@0/**,pk(@1/**))', 'tr', 1)).toBe(true)
  })

  it('proves nothing at another portal', async () => {
    expect(await proves('wsh(multi(2,@0/**,@1/**))', 'wsh', 1, 'https://elsewhere.test')).toBe(
      false,
    )
  })
})
