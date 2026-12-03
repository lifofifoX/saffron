// The modes Saffron builds in: `production` for a release (`wxt build`, and the portal's
// `vite build` and `vite preview`), `development` for the dev servers (`wxt` and the portal's
// `vite`), and two the tests alone use: `regtest` for the builds Playwright loads and `test` for
// Vitest. Any other stops the build, so a mistyped or new mode can't ship a development build.
export const buildModes = ['production', 'development', 'regtest', 'test'] as const

const testModes: readonly string[] = ['regtest', 'test']

// Asked by everything a release builds or trusts differently, the build's config files included.
export function isReleaseBuild(mode: string): boolean {
  if (!buildModes.some((known) => known === mode)) {
    throw new Error(`Unknown build mode "${mode}": Saffron builds in ${buildModes.join(', ')}`)
  }

  return mode === 'production'
}

// Whether the build is one the tests run, against the local regtest stack.
export function isTestBuild(mode: string): boolean {
  return !isReleaseBuild(mode) && testModes.includes(mode)
}
