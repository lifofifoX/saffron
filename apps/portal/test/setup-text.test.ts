import { compileWallet } from '@saffron/miniscript'
import { spendPathRow } from '@saffron/ui'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { previewPolicy } from '../src/setup/policy-preview'
import { sampleKeys } from '../src/setup/sample-keys'
import {
  compileTextOf,
  contextFor,
  isDescriptorText,
  setupTextProblem,
  slotNamesOf,
} from '../src/setup/setup-text'
import { templateKinds, templateTexts } from '../src/setup/templates'
import { loadEngine } from './engine'

vi.mock('../src/engine/engine-client', () => import('./engine-client-in-process'))

function compiled(text: string, context: 'tr' | 'wsh') {
  return compileWallet({
    text: compileTextOf(text),
    keys: sampleKeys(slotNamesOf(text).length, 'regtest'),
    context,
    network: 'regtest',
  })
}

beforeAll(loadEngine)

describe('templates', () => {
  it.each(templateKinds.flatMap((kind) => [[kind, 'tr'] as const, [kind, 'wsh'] as const]))(
    'compiles the %s template for %s',
    (kind, context) => {
      const text = templateTexts[kind]

      expect(setupTextProblem(text)).toBeNull()
      expect(compiled(text, context).paths.length).toBeGreaterThan(0)
    },
  )

  it('names its keys', () => {
    expect(slotNamesOf(templateTexts.multisig)).toEqual(['Alice', 'Bob', 'Carol'])
    expect(slotNamesOf(templateTexts.recovery)).toEqual(['Owner', 'Alice', 'Bob', 'Carol'])
  })

  it("opens the heir's path a year after each coin confirms, so the owner can refresh it", () => {
    expect(compiled(templateTexts.inheritance, 'tr').paths.map((path) => path.older)).toEqual([
      null,
      52_560,
    ])
  })

  it('decays a multisig by one signature after the wait', () => {
    const paths = compiled(templateTexts.decaying, 'wsh').paths

    expect(paths.map((path) => [path.signers[0]?.threshold, path.older])).toEqual([
      [3, null],
      [2, 52_560],
    ])
  })
})

describe('setup text', () => {
  it('takes key names as on sipa.be: a slot per name, in first use, compiled as @0, @1', () => {
    const policy = 'and(pk(A),or(pk(B),or(9@pk(Carol),older(1000))))'
    const miniscript = 'and_v(v:pk(B),or_d(multi_a(2,A,C),and_v(vc:pk_k(D),older(10))))'

    expect(slotNamesOf(policy)).toEqual(['A', 'B', 'Carol'])
    expect(compileTextOf(policy)).toBe('and(pk(@0),or(pk(@1),or(9@pk(@2),older(1000))))')
    expect(slotNamesOf(miniscript)).toEqual(['B', 'A', 'C', 'D'])
    expect(compileTextOf(miniscript)).toBe(
      'and_v(v:pk(@0),or_d(multi_a(2,@1,@2),and_v(vc:pk_k(@3),older(10))))',
    )
    expect(compileTextOf('or(and(pk(B),pk(A)),and(pk(B),older(10)))')).toBe(
      'or(and(pk(@0),pk(@1)),and(pk(@0),older(10)))',
    )
    expect(slotNamesOf('or(pk(@1),pk(@0))')).toEqual(['', ''])

    for (const context of ['tr', 'wsh'] as const) {
      expect(
        compiled(policy, context).paths.map((path) => [path.signers.length, path.older]),
      ).toEqual([
        [2, null],
        [1, 1000],
      ])
    }

    expect(compiled(miniscript, 'tr').paths).toHaveLength(2)
  })

  it('names keys in multi, pkh and pk_h, and reads a text over several lines', () => {
    const witnessScript = 'or_d(multi(2,A,B),and_v(v:pkh(C),and_v(vc:pk_h(D),older(10))))'
    const spaced = 'and(pk(A),\n  or(pk(B), older(1000)))\n'

    expect(compileTextOf(witnessScript)).toBe(
      'or_d(multi(2,@0,@1),and_v(v:pkh(@2),and_v(vc:pk_h(@3),older(10))))',
    )
    expect(compiled(witnessScript, 'wsh').paths).toHaveLength(2)
    expect(setupTextProblem(spaced)).toBeNull()
    expect(slotNamesOf(spaced)).toEqual(['A', 'B'])
    expect(compileTextOf(spaced)).toBe('and(pk(@0),or(pk(@1),older(1000)))')
    expect(compiled(spaced, 'tr').paths).toHaveLength(2)
  })

  it.each([
    ['pk(@0)', null],
    ['pk(A)', null],
    [' ', 'Write a policy'],
    ['or(pk(@0),pk(@2))', 'Number keys from @0 without gaps: @1 is missing'],
    ['older(10)', 'Name the keys, like pk(Alice)'],
    ['or(pk(A),pk(@1))', 'Name every key or number every key, not both'],
    [
      "or(pk(A),pk([00000000/87'/1'/0']tpubD6Nz))",
      'Key names start with a letter, up to 20 letters, digits or _',
    ],
    ['tr(@0/**,pk(B))', 'Write a descriptor’s keys as @0, @1…'],
    ['or(pk(A),and(pk(B),sha256(H)))', 'sha256() takes 64 hex characters'],
    [`or(pk(@0),and(pk(@1),hash160(${'ab'.repeat(20)})))`, null],
    [
      `thresh(1,${Array.from({ length: 21 }, (_, position) => `pk(K${position})`).join(',')})`,
      'At most 20 keys',
    ],
    [`pk(A)${' '.repeat(10_000)}`, 'Too long'],
  ])('checks %j', (text, problem) => {
    expect(setupTextProblem(text)).toBe(problem)
  })

  it('takes the script type from a descriptor, and the picked one otherwise', () => {
    expect(contextFor(' wsh(pk(@0/**))', 'tr')).toBe('wsh')
    expect(contextFor('tr(@0/**)', 'wsh')).toBe('tr')
    expect(contextFor(templateTexts.multisig, 'wsh')).toBe('wsh')
    expect(isDescriptorText('\ntr(@0/**)')).toBe(true)
    expect(isDescriptorText('thresh(2,pk(A),pk(B))')).toBe(false)
  })
})

describe('policy preview', () => {
  it('says who can spend, by key name', async () => {
    const preview = await previewPolicy(templateTexts.recovery, 'tr', 'regtest')

    expect(preview.keys).toEqual(['Owner', 'Alice', 'Bob', 'Carol'])
    expect(preview.paths.map((path) => spendPathRow(path, preview.labelOf, null))).toEqual([
      { who: 'Owner', when: null, estimate: null },
      {
        who: 'Any 2 of Alice, Bob and Carol',
        when: 'After 52,560 blocks per coin',
        estimate: 'about 365 days',
      },
    ])
  })

  it('reads miniscript as written', async () => {
    const preview = await previewPolicy('and_v(v:pk(A),older(10))', 'wsh', 'regtest')

    expect(preview.paths.map((path) => spendPathRow(path, preview.labelOf, null))).toEqual([
      { who: 'A', when: 'After 10 blocks per coin', estimate: 'about 100 minutes' },
    ])
  })

  it('says what is wrong', async () => {
    await expect(previewPolicy('older(10)', 'tr', 'regtest')).rejects.toThrow(
      'Name the keys, like pk(Alice)',
    )
    await expect(previewPolicy('pk(A)', 'tr', 'regtest')).rejects.toThrow('script leaf')
  })
})
