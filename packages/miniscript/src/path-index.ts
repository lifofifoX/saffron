import type { SpendPath, WalletAnalysis } from './types'

// A page or a posted event names a path by its contents; it counts only as one of the wallet's own.
export function pathIndexOf(analysis: WalletAnalysis, path: SpendPath): number | null {
  const wanted = canonicalPath(path)
  const index = analysis.paths.findIndex((candidate) => canonicalPath(candidate) === wanted)

  return index === -1 ? null : index
}

// One spelling per path, whatever order its fields came in.
export function canonicalPath(value: SpendPath): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    typeof inner === 'object' && inner !== null && !Array.isArray(inner)
      ? Object.fromEntries(
          Object.entries(inner).sort(([first], [second]) => (first < second ? -1 : 1)),
        )
      : inner,
  )
}
