import { describe, expect, it } from 'vitest'
import { outputUrl, transactionUrl } from '../src'

const txid = 'a'.repeat(64)

describe('explorer links', () => {
  it("open a transaction or one of its outputs on mempool.space, but not regtest's", () => {
    expect(transactionUrl('mainnet', txid)).toBe(`https://mempool.space/tx/${txid}`)
    expect(outputUrl('mainnet', `${txid}:3`)).toBe(`https://mempool.space/tx/${txid}#vout=3`)
    expect(transactionUrl('testnet4', txid)).toBe(`https://mempool.space/testnet4/tx/${txid}`)
    expect(transactionUrl('regtest', txid)).toBeNull()
    expect(outputUrl('regtest', `${txid}:3`)).toBeNull()
  })
})
