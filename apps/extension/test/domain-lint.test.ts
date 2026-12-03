import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { domainPackages, repositoryRoot } from './domain-packages'

const biome = join(repositoryRoot, 'node_modules/.bin/biome')
const trees: string[] = []

afterAll(() => {
  for (const tree of trees) rmSync(tree, { recursive: true, force: true })
})

// Biome matches a rule's files from where its config is, so the sources are linted in a copy of
// the repository's layout, under the repository's own biome.json.
function refusedFiles(sources: Record<string, string>): string[] {
  const tree = mkdtempSync(join(tmpdir(), 'saffron-domain-lint-'))

  trees.push(tree)
  copyFileSync(join(repositoryRoot, 'biome.json'), join(tree, 'biome.json'))

  for (const [path, source] of Object.entries(sources)) {
    mkdirSync(dirname(join(tree, path)), { recursive: true })
    writeFileSync(join(tree, path), source)
  }

  const { stdout, stderr } = spawnSync(biome, ['lint', '--vcs-enabled=false', '.'], {
    cwd: tree,
    encoding: 'utf8',
  })
  const refusals = `${stdout}${stderr}`.matchAll(
    /^(\S+):\d+:\d+ lint\/style\/noRestrictedGlobals/gm,
  )

  return [...refusals].map(([, path]) => path ?? '').sort()
}

describe("the domain packages' lint rules", () => {
  it('refuse a browser global, named alone or through globalThis', () => {
    const sources = Object.fromEntries(
      domainPackages.flatMap((name) => [
        [`packages/${name}/src/bare.ts`, 'export const title = document.title\n'],
        [`packages/${name}/src/qualified.ts`, 'export const title = globalThis.document.title\n'],
      ]),
    )

    expect(refusedFiles(sources)).toEqual(Object.keys(sources).sort())
  })

  // TypeScript's webworker library, which their sources are typechecked against, offers these.
  it('refuse what a dedicated worker has and a service worker lacks', () => {
    const names = [
      'FileReaderSync',
      'Worker',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'postMessage',
      'close',
      'name',
    ]
    const sources = Object.fromEntries(
      names.map((name) => [`packages/core/src/${name}.ts`, `export const used = ${name}\n`]),
    )

    expect(refusedFiles(sources)).toEqual(Object.keys(sources).sort())
  })

  it('leave the same code alone in a package that runs in a page', () => {
    const sources = {
      'packages/ui/src/bare.ts': 'export const title = document.title\n',
      'packages/ui/src/qualified.ts': 'export const title = globalThis.document.title\n',
    }

    expect(refusedFiles(sources)).toEqual([])
  })
})
