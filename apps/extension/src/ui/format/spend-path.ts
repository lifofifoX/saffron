import { describeHashLock, describeSecrets, describeWait } from '@saffron/ui'
import type { CosignedPath, CosignedSigners, SpendPathSummary } from '../../shared/wallet-types'

// Who signs along a path, like "Your key" or "2 of your keys, with a secret".
export function describePathSigners(summary: SpendPathSummary): string {
  return withSecrets(yourKeys(summary.signatureCount), summary)
}

export function describeCosignedSigners(path: CosignedSigners): string {
  const cosigners =
    path.cosignerSignatures === 1 ? '1 cosigner' : `${path.cosignerSignatures} cosigners`

  return withSecrets(`${yourKeys(path.signatureCount)} and ${cosigners}`, path)
}

// Who signs a path beside the seed, by name: "With Bob or Carol".
export function describeCosigners(path: Pick<CosignedPath, 'cosigners'>): string {
  return `With ${path.cosigners}`
}

// The locks a path's secrets open, which is all that tells apart two paths the same keys sign:
// "Secret for sha256(0123abcd…89ef)".
export function describePathSecrets({ hashes }: SpendPathSummary): string | null {
  if (hashes.length === 0) return null

  return `${hashes.length === 1 ? 'Secret' : 'Secrets'} for ${hashes.map(describeHashLock).join(', ')}`
}

// When a path can spend: "Any time", or what it waits for.
export function describePathWait(summary: SpendPathSummary): string {
  return describeWait(summary) ?? 'Any time'
}

// A path in one line, as Review shows it: "Your key, after 144 blocks per coin".
export function describeSpendPath(summary: SpendPathSummary): string {
  const wait = describeWait(summary)

  return wait
    ? `${describePathSigners(summary)}, ${wait.charAt(0).toLowerCase()}${wait.slice(1)}`
    : describePathSigners(summary)
}

function yourKeys(count: number): string {
  return count === 1 ? 'Your key' : `${count} of your keys`
}

function withSecrets(signers: string, summary: SpendPathSummary): string {
  const secrets = describeSecrets(summary.hashes.length)

  return secrets ? `${signers}, ${secrets}` : signers
}
