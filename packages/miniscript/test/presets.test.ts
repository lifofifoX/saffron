import { describe, expect, it } from 'vitest'
import {
  buildPresetPolicy,
  defaultPreset,
  pickedPreset,
  presetKinds,
  presetProblem,
  presetTexts,
} from '../src'

describe('policy presets', () => {
  it('builds valid policies for every default preset', () => {
    expect(presetTexts.multisig).toBe('thresh(2,pk(Alice),pk(Bob),pk(Carol))')
    expect(presetTexts.inheritance).toBe('or(pk(Owner),and(pk(Heir),older(52560)))')
    expect(presetTexts.recovery).toBe(
      'or(pk(Owner),and(thresh(2,pk(Alice),pk(Bob),pk(Carol)),older(52560)))',
    )
    expect(presetTexts.decaying).toBe('thresh(3,pk(Alice),pk(Bob),pk(Carol),older(52560))')

    for (const kind of presetKinds) {
      expect(presetProblem(defaultPreset(kind))).toBeNull()
    }
  })

  // A second click on the template shown would otherwise put 2 of 3 back under a 3 of 3.
  it('keeps what is set in the template shown when it is picked again', () => {
    const edited = { kind: 'multisig' as const, threshold: 3, signers: ['Ann', 'Ben', 'Cy'] }

    expect(pickedPreset('multisig', edited)).toBe(edited)
    expect(pickedPreset('decaying', edited)).toEqual(defaultPreset('decaying'))
    expect(pickedPreset('multisig', null)).toEqual(defaultPreset('multisig'))
  })

  it('builds custom threshold, signer counts, and timelocks', () => {
    expect(
      buildPresetPolicy({
        kind: 'multisig',
        threshold: 3,
        signers: ['Alice', 'Bob', 'Carol', 'Dave', 'Erin'],
      }),
    ).toBe('thresh(3,pk(Alice),pk(Bob),pk(Carol),pk(Dave),pk(Erin))')

    expect(
      buildPresetPolicy({
        kind: 'recovery',
        owner: 'Hot',
        threshold: 1,
        recoverySigners: ['Cold'],
        waitBlocks: 12_960,
      }),
    ).toBe('or(pk(Hot),and(pk(Cold),older(12960)))')
  })

  it('refuses invalid thresholds, duplicate names, unspendable, and out-of-range waits', () => {
    expect(presetProblem({ kind: 'multisig', threshold: 2, signers: ['Alice'] })).toContain(
      'at least 2',
    )
    expect(presetProblem({ kind: 'multisig', threshold: 4, signers: ['Alice', 'Bob'] })).toContain(
      'between 1 and 2',
    )
    expect(
      presetProblem({ kind: 'multisig', threshold: 2, signers: ['Alice', 'Alice'] }),
    ).toContain('already named')
    expect(
      presetProblem({ kind: 'inheritance', owner: 'Owner', heir: 'unspendable', waitBlocks: 144 }),
    ).toContain('unspendable')
    expect(
      presetProblem({ kind: 'inheritance', owner: 'Owner', heir: 'Heir', waitBlocks: 0 }),
    ).toContain('Wait')
    expect(
      presetProblem({ kind: 'inheritance', owner: 'Owner', heir: 'Heir', waitBlocks: 70_000 }),
    ).toContain('Wait')
  })
})
