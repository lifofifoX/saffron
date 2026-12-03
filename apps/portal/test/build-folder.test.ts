import { describe, expect, it } from 'vitest'
import config from '../vite.config'

function builtInto(mode: string): string | undefined {
  return config({ mode, command: 'build' }).build?.outDir
}

describe("the folder the portal's build is written to", () => {
  // A deploy uploads dist, and Playwright builds the portal for regtest whenever a run starts.
  // Written to the same folder, a regtest portal could be the build a deploy takes.
  it('is one of its own for a build the tests run, apart from the one a deploy uploads', () => {
    expect(builtInto('regtest')).toBe('dist-regtest')
    expect(builtInto('production')).toBe('dist')
  })
})
