import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it, onTestFinished } from 'vitest'
import { manifestPublicKey, missingManifestKeyMessage } from '../scripts/manifest-key'
import buildConfig from '../wxt.config'

const createKeyScript = resolve(import.meta.dirname, '../../../scripts/create-manifest-key.ts')

// Another run's key lands while this run generates its own, after any check this run made first.
const otherRunWritesItsKey = `
import crypto from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'

const generate = crypto.generateKeyPairSync

crypto.generateKeyPairSync = (...options) => {
  writeFileSync(process.env.OTHER_RUN_KEY_FILE, 'the other run')

  return generate(...options)
}

syncBuiltinESMExports()
`

function keyFile(content: string): string {
  const file = join(mkdtempSync(join(tmpdir(), 'saffron-manifest-key-')), 'manifest-public-key.txt')

  writeFileSync(file, content)

  return file
}

async function startBuild(manifest: { key?: string }): Promise<void> {
  const hooks: Record<string, unknown> = buildConfig.hooks ?? {}
  const beforeBuild = hooks['build:before']

  if (typeof beforeBuild !== 'function') throw new Error('Nothing is checked before a build')

  await beforeBuild({ config: { manifest } })
}

describe('manifest key', () => {
  const missingFile = join(tmpdir(), 'saffron-no-such-key.txt')

  it("is the environment's, else the one the key file holds", () => {
    const file = keyFile('from-file\n')

    expect(manifestPublicKey({ SAFFRON_MANIFEST_KEY: 'from-environment' }, file)).toBe(
      'from-environment',
    )
    expect(manifestPublicKey({}, file)).toBe('from-file')
    expect(manifestPublicKey({}, missingFile)).toBeUndefined()
  })

  it('stops a build that has none, so no build takes its ID from its folder', async () => {
    await expect(startBuild({})).rejects.toThrow(missingManifestKeyMessage)
    await expect(startBuild({ key: '' })).rejects.toThrow(missingManifestKeyMessage)
  })

  it('lets a build with one start', async () => {
    await expect(startBuild({ key: 'from-file' })).resolves.toBeUndefined()
  })

  it('is never replaced, even by a run that started before another wrote one', () => {
    // A copy of the script makes its keys in a folder of its own, never the repository's .keys.
    const folder = mkdtempSync(join(tmpdir(), 'saffron-create-key-'))
    const script = join(folder, 'scripts', 'create-manifest-key.ts')
    const privateKeyFile = join(folder, '.keys', 'manifest-key.pem')
    const otherRun = join(folder, 'other-run.mjs')

    onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
    mkdirSync(join(folder, 'scripts'))
    mkdirSync(join(folder, '.keys'))
    copyFileSync(createKeyScript, script)
    writeFileSync(join(folder, 'package.json'), '{ "type": "module" }')
    writeFileSync(otherRun, otherRunWritesItsKey)

    const run = spawnSync(process.execPath, ['--import', pathToFileURL(otherRun).href, script], {
      encoding: 'utf8',
      env: { ...process.env, OTHER_RUN_KEY_FILE: privateKeyFile },
    })

    expect(run.status).toBe(1)
    expect(run.stderr).toContain('already exists')
    expect(readFileSync(privateKeyFile, 'utf8')).toBe('the other run')
  })
})
