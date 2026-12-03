import { countsTime, type ScriptPath } from '@saffron/core'
import type { SpendPath, WalletAnalysis } from './types'

// What a coin spent along this path needs: its sequence, lock time, timelocks and input weight.
export function scriptPathOf(path: SpendPath): ScriptPath {
  return {
    sequence: path.sequence,
    lockTime: path.lockTime,
    older: path.older,
    after: path.after,
    inputWeight: path.inputWeight,
  }
}

// A path counting time since a coin confirmed needs each coin's lock start read from the chain.
export function needsLockStartTimes(analysis: WalletAnalysis): boolean {
  return analysis.paths.some((path) => path.older !== null && countsTime(path.older))
}
