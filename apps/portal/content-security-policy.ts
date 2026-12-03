import { defaultEndpoints, networkForMode } from '@saffron/chain/default-endpoints'
import type { Plugin } from 'vite'

// The Worker serves the portal's files with _headers. The page loads only its own files and talks
// only to its own origin, where the relay answers, over HTTP and WebSocket ('self' covers both),
// and to the build's Esplora and ord servers.
export function contentSecurityPolicy(mode: string): Plugin {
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

  return {
    name: 'saffron-content-security-policy',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: '_headers',
        source: [
          '/*',
          `  Content-Security-Policy: ${policy}`,
          '  Referrer-Policy: no-referrer',
          '  X-Content-Type-Options: nosniff',
          // A page that opened the portal's tab keeps no handle to it, so it can't send it on to
          // an invite link once the user has signed in.
          '  Cross-Origin-Opener-Policy: same-origin',
          '',
        ].join('\n'),
      })
    },
  }
}
