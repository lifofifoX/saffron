import { withoutTrailingSlashes } from './http'

const privateAddressPattern =
  /^(?:(?:10|127)\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)$/

// Plain http could let anyone on the network path lie about which coins carry
// inscriptions, so it is only accepted for a server on the user's own network.
export function parseEndpointUrl(value: string): string {
  let url: URL

  try {
    url = new URL(value.trim())
  } catch {
    throw new Error('Enter a full URL, like https://example.com')
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Use an https URL')
  }

  if (url.protocol === 'http:' && !isOwnNetworkHost(url.hostname)) {
    throw new Error('Use https, except for a server on your own network')
  }

  if (url.username || url.password || url.search || url.hash) {
    throw new Error('Leave out any login, query or fragment')
  }

  return `${url.origin}${withoutTrailingSlashes(url.pathname)}`
}

function isOwnNetworkHost(hostname: string): boolean {
  if (hostname === 'localhost' || hostname === '[::1]') return true

  return hostname.endsWith('.local') || privateAddressPattern.test(hostname)
}
