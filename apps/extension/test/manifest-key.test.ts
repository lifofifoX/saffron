import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { manifestPublicKey, missingManifestKeyMessage } from '../scripts/manifest-key'
import buildConfig from '../wxt.config'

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
})
