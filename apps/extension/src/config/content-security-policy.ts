import { defaultEndpoints, networkForMode, ordPreviewPrefix } from '@saffron/chain'

// The pages frame only the inscription sandbox page, which is the extension's own.
export function extensionPagesPolicy(): string {
  return [
    "script-src 'self' 'wasm-unsafe-eval'",
    "object-src 'none'",
    "frame-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ')
}

// The inscription sandbox page: an opaque origin that runs only its own script, reaches no host,
// and frames only the built-in ord server's previews.
export function sandboxPagePolicy(mode: string): string {
  return [
    'sandbox allow-scripts',
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    'img-src blob:',
    `frame-src ${ordPreviewPrefix(defaultEndpoints[networkForMode(mode)].ordUrl)}`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ')
}

// What the sandbox page requires of an ord preview: at least ord's own policy for HTML, which lets
// the inscription's code load and fetch only from ord. CSP covers neither WebRTC nor preconnect.
export const previewPolicy = "default-src 'self' 'unsafe-eval' 'unsafe-inline' data: blob:"
