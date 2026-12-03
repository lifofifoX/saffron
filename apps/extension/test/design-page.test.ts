import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { buildModes } from '@saffron/chain'
import { describe, expect, it } from 'vitest'
import buildConfig from '../wxt.config'

const entrypointNames = readdirSync(resolve(import.meta.dirname, '../src/entrypoints')).map(
  (file) => {
    const [name = ''] = file.split('.')

    return name
  },
)

async function entrypointsLeftOut(mode: string): Promise<string[]> {
  const hooks: Record<string, unknown> = buildConfig.hooks ?? {}
  const resolved = hooks['entrypoints:resolved']
  const entrypoints = entrypointNames.map((name) => ({ name, skipped: false }))

  if (typeof resolved === 'function') await resolved({ config: { mode } }, entrypoints)

  return entrypoints.filter((entrypoint) => entrypoint.skipped).map((entrypoint) => entrypoint.name)
}

describe('the design gallery', () => {
  it('is left out of a release build, alone', async () => {
    expect(entrypointNames).toContain('design')
    expect(await entrypointsLeftOut('production')).toEqual(['design'])
  })

  it("is built by the dev server and in the tests' builds", async () => {
    for (const mode of buildModes.filter((known) => known !== 'production')) {
      expect(await entrypointsLeftOut(mode)).toEqual([])
    }
  })
})
