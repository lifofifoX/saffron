import { averageBlockSeconds } from '@saffron/core'
import { keyNameProblem } from './key-names'
import { maximumRelativeBlocks, maximumWalletKeys } from './limits'

// Policy presets for building common miniscript policies with named keys and relative block
// timelocks.

export type PresetKind = 'multisig' | 'inheritance' | 'recovery' | 'decaying'

export const presetKinds: readonly PresetKind[] = [
  'multisig',
  'inheritance',
  'recovery',
  'decaying',
]

export const presetNames: Record<PresetKind, string> = {
  multisig: 'Multisig',
  inheritance: 'Inheritance',
  recovery: 'Recovery vault',
  decaying: 'Decaying multisig',
}

export type WaitChoice = { label: string; blocks: number }

export const blocksPerDay = (24 * 60 * 60) / averageBlockSeconds

// Common wait presets, each well inside BIP68's 65,535-block ceiling (~15 months).
export const waitChoices: readonly WaitChoice[] = [
  { label: '30 days', blocks: 30 * blocksPerDay },
  { label: '90 days', blocks: 90 * blocksPerDay },
  { label: '6 months', blocks: 180 * blocksPerDay },
  { label: '1 year', blocks: 365 * blocksPerDay },
]

export const defaultWaitBlocks = 365 * blocksPerDay // 52,560 blocks (~1 year)

export type MultisigPreset = {
  kind: 'multisig'
  threshold: number
  signers: string[]
}

export type InheritancePreset = {
  kind: 'inheritance'
  owner: string
  heir: string
  waitBlocks: number
}

export type RecoveryPreset = {
  kind: 'recovery'
  owner: string
  threshold: number
  recoverySigners: string[]
  waitBlocks: number
}

export type DecayingPreset = {
  kind: 'decaying'
  signers: string[]
  waitBlocks: number
}

export type PresetSpec = MultisigPreset | InheritancePreset | RecoveryPreset | DecayingPreset

export function defaultPreset(kind: PresetKind): PresetSpec {
  switch (kind) {
    case 'multisig':
      return { kind: 'multisig', threshold: 2, signers: ['Alice', 'Bob', 'Carol'] }
    case 'inheritance':
      return {
        kind: 'inheritance',
        owner: 'Owner',
        heir: 'Heir',
        waitBlocks: defaultWaitBlocks,
      }
    case 'recovery':
      return {
        kind: 'recovery',
        owner: 'Owner',
        threshold: 2,
        recoverySigners: ['Alice', 'Bob', 'Carol'],
        waitBlocks: defaultWaitBlocks,
      }
    case 'decaying':
      return {
        kind: 'decaying',
        signers: ['Alice', 'Bob', 'Carol'],
        waitBlocks: defaultWaitBlocks,
      }
  }
}

// What picking a template starts from: its defaults, or what is set in it already when it is the
// one shown, so picking it again undoes none of that.
export function pickedPreset(kind: PresetKind, shown: PresetSpec | null): PresetSpec {
  return shown?.kind === kind ? shown : defaultPreset(kind)
}

export const presetTexts: Record<PresetKind, string> = {
  multisig: buildPresetPolicy(defaultPreset('multisig')),
  inheritance: buildPresetPolicy(defaultPreset('inheritance')),
  recovery: buildPresetPolicy(defaultPreset('recovery')),
  decaying: buildPresetPolicy(defaultPreset('decaying')),
}

export function presetProblem(spec: PresetSpec): string | null {
  switch (spec.kind) {
    case 'multisig':
      return multisigProblem(spec)
    case 'inheritance':
      return inheritanceProblem(spec)
    case 'recovery':
      return recoveryProblem(spec)
    case 'decaying':
      return decayingProblem(spec)
  }
}

export function buildPresetPolicy(spec: PresetSpec): string {
  const problem = presetProblem(spec)

  if (problem) throw new Error(problem)

  switch (spec.kind) {
    case 'multisig':
      return thresholdPolicy(spec.threshold, spec.signers)
    case 'inheritance':
      return `or(pk(${spec.owner}),and(pk(${spec.heir}),older(${spec.waitBlocks})))`
    case 'recovery':
      return `or(pk(${spec.owner}),and(${thresholdPolicy(spec.threshold, spec.recoverySigners)},older(${spec.waitBlocks})))`
    case 'decaying':
      return `thresh(${spec.signers.length},${spec.signers.map((name) => `pk(${name})`).join(',')},older(${spec.waitBlocks}))`
  }
}

function thresholdPolicy(threshold: number, signers: readonly string[]): string {
  if (signers.length === 1 && threshold === 1) return `pk(${signers[0]})`

  return `thresh(${threshold},${signers.map((name) => `pk(${name})`).join(',')})`
}

function namesProblem(names: readonly string[]): string | null {
  if (names.length > maximumWalletKeys) {
    return `A wallet can have at most ${maximumWalletKeys} keys`
  }

  for (let index = 0; index < names.length; index += 1) {
    const problem = keyNameProblem(names, index, names[index] ?? '')

    if (problem) return problem
  }

  return null
}

function waitProblem(blocks: number): string | null {
  if (!Number.isSafeInteger(blocks) || blocks < 1 || blocks > maximumRelativeBlocks) {
    return `Wait must be between 1 and ${maximumRelativeBlocks.toLocaleString('en-US')} blocks`
  }

  return null
}

function multisigProblem(spec: MultisigPreset): string | null {
  if (spec.signers.length < 2) return 'Multisig needs at least 2 signers'
  if (
    !Number.isSafeInteger(spec.threshold) ||
    spec.threshold < 1 ||
    spec.threshold > spec.signers.length
  ) {
    return `Required signatures must be between 1 and ${spec.signers.length}`
  }

  return namesProblem(spec.signers)
}

function inheritanceProblem(spec: InheritancePreset): string | null {
  return namesProblem([spec.owner, spec.heir]) ?? waitProblem(spec.waitBlocks)
}

function recoveryProblem(spec: RecoveryPreset): string | null {
  if (spec.recoverySigners.length < 1) return 'Recovery needs at least 1 recovery signer'
  if (
    !Number.isSafeInteger(spec.threshold) ||
    spec.threshold < 1 ||
    spec.threshold > spec.recoverySigners.length
  ) {
    return `Required recovery signatures must be between 1 and ${spec.recoverySigners.length}`
  }

  return namesProblem([spec.owner, ...spec.recoverySigners]) ?? waitProblem(spec.waitBlocks)
}

function decayingProblem(spec: DecayingPreset): string | null {
  if (spec.signers.length < 2) return 'Decaying multisig needs at least 2 signers'

  return namesProblem(spec.signers) ?? waitProblem(spec.waitBlocks)
}
