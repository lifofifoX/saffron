import { describe, expect, it } from 'vitest'
import { buildModes, isReleaseBuild, isTestBuild, networkForMode } from '../src'

describe('build modes', () => {
  it('run mainnet in a release build and in a dev server', () => {
    expect(isReleaseBuild('production')).toBe(true)
    expect(isReleaseBuild('development')).toBe(false)

    for (const mode of ['production', 'development']) {
      expect(isTestBuild(mode)).toBe(false)
      expect(networkForMode(mode)).toBe('mainnet')
    }
  })

  it('run regtest only in the builds the tests use', () => {
    const others = buildModes.filter((mode) => mode !== 'production' && mode !== 'development')

    expect(others).toEqual(['regtest', 'test'])

    for (const mode of others) {
      expect(isReleaseBuild(mode)).toBe(false)
      expect(isTestBuild(mode)).toBe(true)
      expect(networkForMode(mode)).toBe('regtest')
    }
  })

  it('stop a build in any other mode, so a mistyped one ships no development build', () => {
    const modes = 'production, development, regtest, test'

    for (const mode of ['prod', 'staging', 'mainnet', 'Production', '']) {
      const message = `Unknown build mode "${mode}": Saffron builds in ${modes}`

      expect(() => isReleaseBuild(mode)).toThrow(message)
      expect(() => isTestBuild(mode)).toThrow(message)
      expect(() => networkForMode(mode)).toThrow(message)
    }
  })
})
