import { analyzeWallet, type WalletAnalysis } from '@saffron/miniscript'
import type { WalletNetwork } from '../../shared/wallet-types'
import { ensureMiniscriptEngine } from './miniscript-engine'

const analyses = new Map<string, WalletAnalysis>()

export async function analyzeDescriptor(
  descriptor: string,
  network: WalletNetwork,
): Promise<WalletAnalysis> {
  await ensureMiniscriptEngine()

  const key = `${network}:${descriptor}`
  const known = analyses.get(key)

  if (known) return known

  const analysis = analyzeWallet(descriptor, network)

  analyses.set(key, analysis)

  return analysis
}

// A descriptor a site sent: until the user adds it, nothing about it is kept.
export async function analyzeWithoutCaching(
  descriptor: string,
  network: WalletNetwork,
): Promise<WalletAnalysis> {
  await ensureMiniscriptEngine()

  return analyzeWallet(descriptor, network)
}
