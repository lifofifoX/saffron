import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { type AddressChain, relativeTimeFlag } from '@saffron/core'
import { beforeAll, describe, expect, it } from 'vitest'
import { analyzeWallet, type CompileRequest, compileWallet, deriveScripts } from '../src'
import { loadEngine, testKey } from '../test/fixtures'

const cli = resolve(import.meta.dirname, '../../../infra/regtest/scripts/cli.sh')
const keys = [testKey(1), testKey(2), testKey(3)].map((key) => key.expression)
const indexes = [0, 1, 2, 3, 4]

type DescriptorInfo = {
  checksum: string
  isrange: boolean
  issolvable: boolean
  hasprivatekeys: boolean
}

const wallets: Record<string, Omit<CompileRequest, 'network'>> = {
  'timelocked recovery in tr': {
    text: 'or(99@pk(@0),1@and(pk(@1),older(10)))',
    keys: keys.slice(0, 2),
    context: 'tr',
  },
  'decaying multisig in tr': {
    text: 'thresh(3,pk(@0),pk(@1),pk(@2),older(100))',
    keys,
    context: 'tr',
  },
  '2-of-3 in wsh': {
    text: 'thresh(2,pk(@0),pk(@1),pk(@2))',
    keys,
    context: 'wsh',
  },
  'miniscript with a height lock in wsh': {
    text: 'or_d(pk(@0),and_v(v:pk(@1),after(1000)))',
    keys: keys.slice(0, 2),
    context: 'wsh',
  },
  'recovery after about 30 days in tr': {
    text: `or(99@pk(@0),1@and(pk(@1),older(${relativeTimeFlag + 5_063})))`,
    keys: keys.slice(0, 2),
    context: 'tr',
  },
  'miniscript with a date lock in wsh': {
    text: 'or_d(pk(@0),and_v(v:pk(@1),after(1803902400)))',
    keys: keys.slice(0, 2),
    context: 'wsh',
  },
}

function bitcoinCli<Response>(...args: string[]): Response {
  return JSON.parse(execFileSync(cli, args, { encoding: 'utf8' })) as Response
}

function engineAddresses(descriptor: string, chain: AddressChain): string[] {
  return deriveScripts({ descriptor, network: 'regtest', chain, indexes }).map(
    (script) => script.address,
  )
}

function coreAddresses(descriptor: string): string[] {
  return bitcoinCli('deriveaddresses', descriptor, JSON.stringify([0, indexes.length - 1]))
}

beforeAll(loadEngine)

describe.each(Object.entries(wallets))('Bitcoin Core agrees on the %s', (_, wallet) => {
  const analysis = () =>
    analyzeWallet(compileWallet({ ...wallet, network: 'regtest' }).descriptor, 'regtest')

  it('accepts the descriptor and its checksum', () => {
    const { descriptor, checksum } = analysis()
    const info = bitcoinCli<DescriptorInfo>('getdescriptorinfo', descriptor)

    expect(info).toMatchObject({ checksum, isrange: true, issolvable: true, hasprivatekeys: false })
  })

  it('derives the same receive and change addresses', () => {
    const { descriptor, receiveDescriptor, changeDescriptor } = analysis()

    expect(engineAddresses(descriptor, 'receive')).toEqual(coreAddresses(receiveDescriptor))
    expect(engineAddresses(descriptor, 'change')).toEqual(coreAddresses(changeDescriptor))
  })
})
