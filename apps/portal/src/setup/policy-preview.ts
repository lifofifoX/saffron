import { type CompileRequest, type MiniscriptNetwork, namedScript } from '@saffron/miniscript'
import { type SpendConditions, spendConditionsOf } from '@saffron/ui'
import { compilePolicy } from '../engine/engine-client'
import { sampleKeys } from './sample-keys'
import {
  compileTextOf,
  contextFor,
  setupTextProblem,
  slotLabelsOf,
  slotNamesOf,
} from './setup-text'
import { analysisKeyNames } from './wallet-setup'

export type PolicyPreview = {
  keys: string[]
  script: string // the miniscript, each key written as its name
  paths: SpendConditions[]
  labelOf: (key: number) => string
}

// Compiles the setup text with throwaway keys, so the creator sees who can spend before anyone
// adds a real key. A restored setup names its slots itself.
export async function previewPolicy(
  text: string,
  picked: CompileRequest['context'],
  network: MiniscriptNetwork,
  labels: string[] = slotLabelsOf(slotNamesOf(text)),
): Promise<PolicyPreview> {
  const problem = setupTextProblem(text)

  if (problem) throw new Error(problem)

  const keys = sampleKeys(labels.length, network)
  const analysis = await compilePolicy({
    text: compileTextOf(text),
    keys,
    context: contextFor(text, picked),
    network,
  })
  const keyNames = analysisKeyNames(analysis, keys, labels)

  return {
    keys: labels,
    script: namedScript(analysis, keyNames),
    paths: analysis.paths.map(spendConditionsOf),
    labelOf: (position) => keyNames[position] ?? '',
  }
}
