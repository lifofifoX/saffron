import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { posix, resolve } from 'node:path'

type BundleChunk = {
  type: 'chunk'
  fileName: string
  isEntry?: boolean
  facadeModuleId?: string | null
  imports: string[]
  dynamicImports: string[]
  modules: Record<string, unknown>
}

type BundleAsset = {
  type: 'asset'
  fileName: string
  source: string | Uint8Array
}

export type BundleItem = BundleChunk | BundleAsset

export type SandboxRestrictions = {
  repoRoot: string
  packages: string[]
  pathPatterns: { glob: string; regex: RegExp }[]
}

const repositoryRoot = resolve(import.meta.dirname, '../../..')
const wxtDevReloadModule = 'wxt/dist/virtual/reload-html.mjs'

function toPosix(path: string): string {
  return path.replaceAll('\\', '/')
}

export function biomeImportGlobToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
  const withGlobs = escaped
    .replace(/^\*\*\//, '(?:.+/)?')
    .replace(/\/\*\*\//g, '/(?:.+/)?')
    .replace(/\/\*\*$/, '/.+')
    .replace(/\*/g, '[^/]+')

  return new RegExp(`^${withGlobs}$`)
}

export function loadSandboxRestrictions(repoRoot = repositoryRoot): SandboxRestrictions {
  const biome = JSON.parse(readFileSync(resolve(repoRoot, 'biome.json'), 'utf8')) as {
    overrides?: Array<{
      includes?: string[]
      linter?: {
        rules?: {
          style?: {
            noRestrictedImports?: {
              options?: { patterns?: Array<{ group?: string[] }> }
            }
          }
        }
      }
    }>
  }

  const packages = new Set<string>()
  const pathGlobs = new Set<string>()

  for (const override of biome.overrides ?? []) {
    if (!override.includes?.some((entry) => entry.includes('apps/extension/src/sandbox'))) continue

    for (const rule of override.linter?.rules?.style?.noRestrictedImports?.options?.patterns ??
      []) {
      for (const pattern of rule.group ?? []) {
        if (pattern.startsWith('**/')) {
          pathGlobs.add(pattern)
        } else {
          const pkg = pattern.replace(/\/\*\*$/, '').replace(/\/\*$/, '')

          if (pkg) packages.add(pkg)
        }
      }
    }
  }

  if (packages.size === 0 && pathGlobs.size === 0) {
    throw new Error('biome.json has no noRestrictedImports override for the inscription sandbox')
  }

  const resolvedRoot = resolve(repoRoot)
  const canonicalRoot = existsSync(resolvedRoot) ? realpathSync(resolvedRoot) : resolvedRoot

  return {
    repoRoot: toPosix(canonicalRoot).replace(/\/+$/, ''),
    packages: [...packages],
    pathPatterns: [...pathGlobs].map((glob) => ({ glob, regex: biomeImportGlobToRegExp(glob) })),
  }
}

function normalizeModuleId(id: string): string {
  return toPosix(id.replace(/^\0+/, '').split('?')[0] ?? '')
}

function toRepoRelativePath(normalizedId: string, repoRoot: string): string | null {
  const rootPrefix = toPosix(repoRoot).replace(/\/+$/, '')

  if (rootPrefix && normalizedId.startsWith(`${rootPrefix}/`)) {
    return normalizedId.slice(rootPrefix.length + 1)
  }

  if (!normalizedId.startsWith('/') && !/^[a-z]:\//i.test(normalizedId)) {
    return normalizedId
  }

  return null
}

function isWxtDevReloadModule(normalizedId: string): boolean {
  return (
    normalizedId === wxtDevReloadModule ||
    normalizedId.endsWith(`/node_modules/${wxtDevReloadModule}`)
  )
}

function restrictedReason(
  moduleId: string,
  restrictions: SandboxRestrictions,
  command?: 'build' | 'serve',
  repoRoot?: string,
): string | null {
  const normalized = normalizeModuleId(moduleId)

  // Stylesheets (such as token CSS imported by inscription.css) are static styles, not JS code.
  if (normalized.endsWith('.css')) return null

  // WXT's serve mode injects its own HTML reloader into every HTML page during `pnpm dev`.
  if (command === 'serve' && isWxtDevReloadModule(normalized)) return null

  for (const pkg of restrictions.packages) {
    if (
      normalized === pkg ||
      normalized.startsWith(`${pkg}/`) ||
      normalized.includes(`/node_modules/${pkg}/`) ||
      normalized.endsWith(`/node_modules/${pkg}`)
    ) {
      return `restricted package "${pkg}" (${normalized})`
    }
  }

  const repoRel = toRepoRelativePath(normalized, repoRoot ?? restrictions.repoRoot)

  if (repoRel) {
    const withoutExt = repoRel.replace(/\.[a-z0-9]+$/i, '')

    for (const { glob, regex } of restrictions.pathPatterns) {
      if (regex.test(repoRel) || regex.test(withoutExt)) {
        return `restricted path "${glob}" (${repoRel})`
      }
    }
  }

  return null
}

function referencedChunkFiles(htmlAsset: BundleAsset): string[] {
  const html =
    typeof htmlAsset.source === 'string'
      ? htmlAsset.source
      : new TextDecoder().decode(htmlAsset.source)
  const files: string[] = []

  for (const match of html.matchAll(/(?:src|href)\s*=\s*(?:"([^"]+)"|'([^']+)')/gi)) {
    const raw = (match[1] ?? match[2] ?? '').split('?')[0]?.split('#')[0] ?? ''

    if (!raw || /^(?:https?:|data:)/i.test(raw)) continue

    const normalized = raw.startsWith('/')
      ? raw.slice(1)
      : posix.normalize(posix.join(posix.dirname(htmlAsset.fileName), raw))

    files.push(normalized)
  }

  return files
}

// Verify the complete Rollup/Vite chunk graph reachable from the inscription sandbox entrypoint
// (including shared chunks and JSX-injected runtimes) stays free of restricted packages and paths.
export function findSandboxBoundaryViolations(
  bundle: Record<string, BundleItem>,
  restrictions: SandboxRestrictions = loadSandboxRestrictions(),
  options?: { command?: 'build' | 'serve'; repoRoot?: string },
): string[] {
  const entryFiles = new Set<string>()
  const activeRepoRoot = options?.repoRoot ?? restrictions.repoRoot

  for (const item of Object.values(bundle)) {
    if (item.type === 'chunk' && item.facadeModuleId) {
      const facade = normalizeModuleId(item.facadeModuleId)
      const relFacade = toRepoRelativePath(facade, activeRepoRoot)

      if (
        relFacade?.startsWith('apps/extension/src/entrypoints/inscription.sandbox/') ||
        facade.includes('/apps/extension/src/entrypoints/inscription.sandbox/')
      ) {
        entryFiles.add(item.fileName)
      }
    } else if (item.type === 'asset' && /(?:^|\/)inscription\.html$/i.test(item.fileName)) {
      for (const ref of referencedChunkFiles(item)) {
        if (bundle[ref]?.type === 'chunk') entryFiles.add(ref)
      }
    }
  }

  const visited = new Set<string>()
  const queue = [...entryFiles]
  const violations: string[] = []

  while (queue.length > 0) {
    const fileName = queue.shift()

    if (!fileName || visited.has(fileName)) continue
    visited.add(fileName)

    const item = bundle[fileName]

    if (item?.type !== 'chunk') continue

    for (const moduleId of Object.keys(item.modules)) {
      const reason = restrictedReason(moduleId, restrictions, options?.command, activeRepoRoot)

      if (reason) violations.push(`${fileName}: ${reason}`)
    }

    for (const dep of [...item.imports, ...item.dynamicImports]) {
      const resolved =
        dep in bundle ? dep : posix.normalize(posix.join(posix.dirname(fileName), dep))

      if (!visited.has(resolved)) queue.push(resolved)
    }
  }

  return violations
}

export function sandboxBoundaryPlugin(command?: 'build' | 'serve') {
  const restrictions = loadSandboxRestrictions()

  return {
    name: 'saffron-sandbox-boundary',
    generateBundle(
      this: { error(message: string): never },
      _options: unknown,
      bundle: Record<string, BundleItem>,
    ) {
      const violations = findSandboxBoundaryViolations(
        bundle,
        restrictions,
        command ? { command } : undefined,
      )

      if (violations.length > 0) {
        this.error(
          `Inscription sandbox bundle pulled restricted dependencies:\n${violations.map((v) => `  - ${v}`).join('\n')}`,
        )
      }
    },
  }
}
