import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const repositoryRoot = resolve(import.meta.dirname, '../../..')

const cachedDefines = new Map<string, Record<string, string>>()

// Set in the bundles and in the unit tests alike.
export function buildDefine(mode = 'test'): Record<string, string> {
  const cached = cachedDefines.get(mode)
  if (cached) return cached

  const defined = {
    'import.meta.env.SAFFRON_BUILD': JSON.stringify(buildId(repositoryRoot, bundleSources(), mode)),
  }
  cachedDefines.set(mode, defined)
  return defined
}

// The same sources and mode give the same id, so builds stay reproducible; any change gives a new one.
export function buildId(root: string, sources: string[], mode?: string): string {
  const entries = sources
    .flatMap((source) => filesIn(join(root, source)))
    .map((file) => ({ file, rel: normalizeRelativePath(relative(root, file)) }))
    .sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))
  const hash = createHash('sha256')

  if (mode !== undefined) hash.update(`mode ${mode}\n`)

  for (const { file, rel } of entries) {
    hash.update(`${rel} ${sha256(readFileSync(file))}\n`)
  }

  return hash.digest('hex').slice(0, 16)
}

export function normalizeRelativePath(path: string): string {
  return path.replaceAll('\\', '/')
}

// Everything the extension's bundles are built from.
export function bundleSources(): string[] {
  const packages = readdirSync(join(repositoryRoot, 'packages'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => [`packages/${entry.name}/package.json`, `packages/${entry.name}/src`])

  return [
    'apps/extension/package.json',
    'apps/extension/public',
    'apps/extension/src',
    'apps/extension/wxt.config.ts',
    ...packages,
    'packages/ledger/build',
    'packages/miniscript/rust/src',
    'packages/miniscript/rust/Cargo.toml',
    'packages/miniscript/rust/Cargo.lock',
    'packages/miniscript/rust/rust-toolchain.toml',
    'packages/miniscript/scripts/build-wasm.sh',
    'packages/miniscript/scripts/wasm-env.sh',
    'pnpm-lock.yaml',
  ]
}

function filesIn(path: string): string[] {
  if (statSync(path).isFile()) return [path]

  return readdirSync(path, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
}

function sha256(content: Buffer): string {
  return createHash('sha256').update(content).digest('hex')
}
