import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// The package as npm would get it: packed, with its own build, and nothing from the workspace.
const packageDirectory = resolve(import.meta.dirname, '..')
const unpacked = mkdtempSync(join(tmpdir(), 'saffron-provider-'))

function packedFile(path: string): string {
  return readFileSync(join(unpacked, 'package', path), 'utf8')
}

beforeAll(() => {
  const output = execFileSync('pnpm', ['pack', '--pack-destination', unpacked, '--json'], {
    cwd: packageDirectory,
    encoding: 'utf8',
  })
  const { filename } = JSON.parse(output.slice(output.indexOf('{'))) as { filename: string }

  execFileSync('tar', ['-xzf', filename, '-C', unpacked])
}, 60_000)

afterAll(() => rmSync(unpacked, { recursive: true, force: true }))

describe('the packed @saffron/provider', () => {
  it('holds only its build, pointed at by its exports', () => {
    const manifest = JSON.parse(packedFile('package.json'))

    expect(manifest.exports).toEqual({
      '.': { types: './dist/index.d.ts', default: './dist/index.js' },
    })
    expect(manifest.private).toBeUndefined()
    expect(manifest.dependencies).toBeUndefined()
    expect(packedFile('README.md')).toContain('window.saffron')
  })

  it('imports no other package, types included', () => {
    for (const file of ['dist/index.js', 'dist/index.d.ts']) {
      expect(packedFile(file)).not.toMatch(/\bfrom\s+['"]|import\(|require\(/)
    }

    expect(packedFile('dist/index.d.ts')).toContain('type SpendPath')
  })

  it('runs as the error codes and argument names the extension uses', async () => {
    const built = await import(pathToFileURL(join(unpacked, 'package', 'dist/index.js')).href)

    expect(built.providerErrorCodes.unauthorized).toBe(4100)
    expect(built.commonParameters.sendBitcoin).toEqual(['toAddress', 'satoshis', 'options'])
    expect(new built.ProviderError({ code: 4001, message: 'No' })).toMatchObject({ code: 4001 })
    expect(built.wbipCodeOf(4001)).toBe(-32000)
    expect(built.wbipMethods).toContain('wallet_connect')
  })
})
