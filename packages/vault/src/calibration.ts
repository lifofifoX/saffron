import { randomBytes } from './bytes'
import { hashPassword, kdfBounds } from './kdf'
import type { KdfSettings } from './types'

const calibratedMemoryKibibytes = 65536
const measuredIterations = 2
const minimumIterations = 2
const maximumIterations = 10

let warmedUp = false

export async function calibrateKdf(targetMilliseconds = 400): Promise<KdfSettings> {
  if (!Number.isFinite(targetMilliseconds) || targetMilliseconds <= 0) {
    throw new RangeError('Target time must be a positive number of milliseconds')
  }

  const settings: KdfSettings = {
    algorithm: 'argon2id',
    memoryKibibytes: calibratedMemoryKibibytes,
    iterations: measuredIterations,
    parallelism: 1,
  }

  // The first run compiles the WebAssembly module, so it stays out of the measurement
  if (!warmedUp) {
    await runSample({
      ...settings,
      memoryKibibytes: kdfBounds.memoryKibibytes.minimum,
      iterations: 1,
    })
    warmedUp = true
  }

  const start = performance.now()

  await runSample(settings)

  const millisecondsPerIteration = (performance.now() - start) / measuredIterations
  const iterations = Math.round(targetMilliseconds / millisecondsPerIteration)

  return {
    ...settings,
    iterations: Math.min(maximumIterations, Math.max(minimumIterations, iterations)),
  }
}

async function runSample(settings: KdfSettings): Promise<void> {
  await hashPassword(randomBytes(16), randomBytes(16), settings)
}
