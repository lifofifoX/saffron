import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { domainPackages, repositoryRoot } from './domain-packages'

const tsc = join(repositoryRoot, 'node_modules/.bin/tsc')
const trees: string[] = []

afterAll(() => {
  for (const tree of trees) rmSync(tree, { recursive: true, force: true })
})

// Each error tsc reports for these sources under a package's own options for its src, as the
// file and the error's first sentence.
function typeErrors(name: string, sources: Record<string, string>): string[] {
  const tree = mkdtempSync(join(tmpdir(), 'saffron-domain-typecheck-'))
  const project = {
    extends: join(repositoryRoot, 'packages', name, 'tsconfig.json'),
    include: ['*.ts'],
  }

  trees.push(tree)
  writeFileSync(join(tree, 'tsconfig.json'), JSON.stringify(project))

  for (const [file, source] of Object.entries(sources)) writeFileSync(join(tree, file), source)

  const { stdout, stderr } = spawnSync(tsc, ['-p', tree], { cwd: tree, encoding: 'utf8' })
  const errors = `${stdout}${stderr}`.matchAll(/^(?:(\S+)\(\d+,\d+\): )?error TS\d+: ([^.]*)/gm)

  return [...errors].map(([, file, message]) => `${basename(file ?? '')}: ${message}`).sort()
}

describe("the domain packages' typecheck of their sources", () => {
  it.each(domainPackages)('refuses a page-only and a Node-only global in %s', (name) => {
    const errors = typeErrors(name, {
      'page.ts': 'export const reader = new DOMParser()\n',
      'node.ts': "export const bytes = Buffer.from('ab', 'hex')\n",
      'worker.ts': [
        "export const answer = fetch('https://example.com', { signal: AbortSignal.timeout(1) })",
        "export const digest = crypto.subtle.digest('SHA-256', new TextEncoder().encode('ab'))",
        '',
      ].join('\n'),
    })

    expect(errors).toEqual([
      "node.ts: Cannot find name 'Buffer'",
      "page.ts: Cannot find name 'DOMParser'",
    ])
  })
})
