import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { buildDefine, buildId, bundleSources, normalizeRelativePath } from '../scripts/build-id'
import { messageVersion } from '../src/messaging/operations'

const temporaryTrees: string[] = []

function sourceTree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'saffron-build-id-'))

  temporaryTrees.push(root)

  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), content)
  }

  return root
}

afterAll(() => {
  for (const root of temporaryTrees) rmSync(root, { recursive: true, force: true })
})

describe('build id', () => {
  const files = { 'src/a.ts': 'export const a = 1', 'src/nested/b.ts': 'export const b = 2' }

  it('is the same for the same sources', () => {
    expect(buildId(sourceTree(files), ['src'])).toBe(buildId(sourceTree(files), ['src']))
  })

  it('changes when a file changes, moves or is added', () => {
    const id = buildId(sourceTree(files), ['src'])

    expect(buildId(sourceTree({ ...files, 'src/a.ts': 'export const a = 3' }), ['src'])).not.toBe(
      id,
    )
    expect(
      buildId(sourceTree({ 'src/a.ts': files['src/a.ts'], 'src/c.ts': files['src/nested/b.ts'] }), [
        'src',
      ]),
    ).not.toBe(id)
    expect(buildId(sourceTree({ ...files, 'src/c.ts': '' }), ['src'])).not.toBe(id)
  })

  it('refuses a source that is missing', () => {
    expect(() => buildId(sourceTree(files), ['lib'])).toThrow()
  })

  it('versions every message between pages and the service worker', () => {
    expect(messageVersion).toMatch(/^[0-9a-f]{16}$/)
  })

  it('hashes extension manifest, workspace manifests, public assets, build mode and WASM build scripts', () => {
    const sources = bundleSources()
    const tree = sourceTree(files)

    expect(sources).toContain('apps/extension/package.json')
    expect(sources).toContain('apps/extension/public')
    expect(sources).toContain('apps/extension/wxt.config.ts')
    expect(sources).toContain('packages/ui/package.json')
    expect(sources).toContain('packages/miniscript/rust/rust-toolchain.toml')
    expect(sources).toContain('packages/miniscript/scripts/build-wasm.sh')
    expect(sources).toContain('packages/miniscript/scripts/wasm-env.sh')
    expect(buildId(tree, ['src'], 'production')).not.toBe(buildId(tree, ['src'], 'regtest'))
    expect(buildDefine('production')['import.meta.env.SAFFRON_BUILD']).toMatch(/^"[0-9a-f]{16}"$/)
    expect(normalizeRelativePath('src\\nested\\b.ts')).toBe('src/nested/b.ts')
  })
})
