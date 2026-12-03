import { expect, it, vi } from 'vitest'
import { analyzeWallet } from '../src'
import { analyze, dropInstance, initSync } from '../wasm/saffron_miniscript.js'
import { loadEngine, testKey } from './fixtures'

vi.mock('../wasm/saffron_miniscript.js', async (importOriginal) => {
  const glue = await importOriginal<typeof import('../wasm/saffron_miniscript.js')>()

  return {
    ...glue,
    analyze: vi.fn(glue.analyze),
    dropInstance: vi.fn(glue.dropInstance),
    initSync: vi.fn(glue.initSync),
  }
})

const wallet = `wsh(pk(${testKey(1).expression}/<0;1>/*))`

it.each([
  new WebAssembly.RuntimeError('unreachable'),
  new RangeError('Maximum call stack size exceeded'),
])('gives the call after one that stopped the engine a new instance: %s', (stopped) => {
  loadEngine()
  vi.mocked(dropInstance).mockClear()
  vi.mocked(analyze).mockImplementationOnce(() => {
    throw stopped
  })

  const instanceOf = () => vi.mocked(initSync).mock.results.at(-1)?.value
  const before = instanceOf()

  expect(() => analyzeWallet(wallet, 'regtest')).toThrow(stopped)
  expect(dropInstance).toHaveBeenCalledTimes(1)
  expect(analyzeWallet(wallet, 'regtest').keys).toHaveLength(1)
  expect(instanceOf()).toBeDefined()
  expect(instanceOf()).not.toBe(before)
})

it("makes the instance at the call after one that couldn't", () => {
  loadEngine()
  vi.mocked(analyze).mockImplementationOnce(() => {
    throw new WebAssembly.RuntimeError('unreachable')
  })

  expect(() => analyzeWallet(wallet, 'regtest')).toThrow(WebAssembly.RuntimeError)

  vi.mocked(initSync).mockImplementationOnce(() => {
    throw new RangeError('WebAssembly.Instance(): Out of memory')
  })

  expect(() => analyzeWallet(wallet, 'regtest')).toThrow('Out of memory')
  expect(analyzeWallet(wallet, 'regtest').keys).toHaveLength(1)
})

it('keeps its instance after a refusal', () => {
  loadEngine()
  vi.mocked(dropInstance).mockClear()

  expect(() => analyzeWallet('wsh(pk(nonsense))', 'regtest')).toThrow()
  expect(dropInstance).not.toHaveBeenCalled()
})
