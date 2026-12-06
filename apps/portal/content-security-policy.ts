import { defaultEndpoints, networkForMode } from '@saffron/chain/default-endpoints'
import type { Plugin } from 'vite'

const hashedFolder = 'assets/'
const keptForAYear = 'Cache-Control: public, max-age=31536000, immutable'

export function contentSecurityPolicy(mode: string): Plugin {
  return {
    name: 'saffron-content-security-policy',
    apply: 'build',
    generateBundle(_options, bundle) {
      this.emitFile({
        type: 'asset',
        fileName: '_headers',
        source: portalHeaders(mode, Object.keys(bundle)),
      })
    },
  }
}

// The Worker serves the portal's files with _headers. The page loads only its own files and talks
// only to its own origin, where the relay answers, over HTTP and WebSocket ('self' covers both),
// and to the build's Esplora and ord servers. files: every file the build wrote.
export function portalHeaders(mode: string, files: readonly string[]): string {
  const { esploraUrl, ordUrl } = defaultEndpoints[networkForMode(mode)]
  const connections = ["'self'", ...[esploraUrl, ordUrl].map((url) => new URL(url).origin)]
  const policy = [
    "default-src 'none'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "worker-src 'self'",
    "style-src 'self'",
    "font-src 'self'",
    "img-src 'self'",
    `connect-src ${[...new Set(connections)].join(' ')}`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ')
  // Vite names every file under assets/ by its contents, so a browser keeps each without asking
  // again. The Worker's rules go by path and it answers a path with no file with the portal's
  // page, so one rule for the folder would keep that page too, at the address of a file another
  // build wrote. Each file gets a rule of its own instead, at the path the Worker serves it from,
  // which has every part percent-encoded.
  const hashedPaths = files
    .filter((file) => file.startsWith(hashedFolder))
    .sort()
    .map((file) => `/${file.split('/').map(encodeURIComponent).join('/')}`)

  return [
    '/*',
    `  Content-Security-Policy: ${policy}`,
    '  Referrer-Policy: no-referrer',
    '  X-Content-Type-Options: nosniff',
    // A browser that loaded the portal over HTTPS asks for it over nothing else for a year.
    '  Strict-Transport-Security: max-age=31536000',
    // A page that opened the portal's tab keeps no handle to it, so it can't send it on to
    // an invite link once the user has signed in.
    '  Cross-Origin-Opener-Policy: same-origin',
    ...hashedPaths.flatMap((path) => [path, `  ${keptForAYear}`]),
    '',
  ].join('\n')
}
