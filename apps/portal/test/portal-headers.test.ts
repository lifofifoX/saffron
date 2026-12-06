import { defaultEndpoints, networkForMode } from '@saffron/chain/default-endpoints'
import { describe, expect, it } from 'vitest'
import { portalHeaders } from '../content-security-policy'

const keptForAYear = 'Cache-Control: public, max-age=31536000, immutable'

// Each path of _headers with the headers its rule sets.
function rulesOf(headers: string): Map<string, string[]> {
  const rules = new Map<string, string[]>()
  let path = ''

  for (const line of headers.split('\n').filter(Boolean)) {
    if (line.startsWith(' ')) {
      rules.get(path)?.push(line.trim())
      continue
    }

    path = line
    rules.set(path, [])
  }

  return rules
}

describe("the portal's _headers", () => {
  // The Worker's rules go by path, and it answers a path with no file with the portal's page. A
  // rule for all of assets/ would have a browser keep that page for a year at the address of a
  // file another build wrote, and find it there once a build writes that file again. The Worker
  // serves a file at its path with every part percent-encoded.
  it('has a browser keep only the files the build named by their contents, each by a rule of its own', () => {
    const rules = rulesOf(
      portalHeaders('production', [
        'index.html',
        'assets/main-CFkW-71k.js',
        'assets/engine-D7CAmn_m.wasm',
        'assets/@ledger-BVENWq41.js',
      ]),
    )

    expect([...rules.keys()]).toEqual([
      '/*',
      '/assets/%40ledger-BVENWq41.js',
      '/assets/engine-D7CAmn_m.wasm',
      '/assets/main-CFkW-71k.js',
    ])
    expect(rules.get('/*')?.some((header) => header.startsWith('Cache-Control'))).toBe(false)
    expect(rules.get('/*')).toContain('Strict-Transport-Security: max-age=31536000')
    expect(rules.get('/assets/main-CFkW-71k.js')).toEqual([keptForAYear])
    expect(rules.get('/assets/engine-D7CAmn_m.wasm')).toEqual([keptForAYear])
    expect(rules.get('/assets/%40ledger-BVENWq41.js')).toEqual([keptForAYear])
  })

  it('lets the engine compile, and the page reach only its own origin and the chain servers', () => {
    const [policy] = rulesOf(portalHeaders('production', [])).get('/*') ?? []
    const { esploraUrl, ordUrl } = defaultEndpoints[networkForMode('production')]
    const chainServers = [...new Set([esploraUrl, ordUrl].map((url) => new URL(url).origin))]

    expect(policy).toContain("script-src 'self' 'wasm-unsafe-eval';")
    expect(policy).toContain(`; connect-src 'self' ${chainServers.join(' ')};`)
  })
})
