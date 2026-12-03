// Pages that get window.saffron, and the only origins whose requests Saffron answers: secure
// sites, and local development servers.
const localHosts = ['localhost', '127.0.0.1']

export const providerMatches = ['https://*/*', ...localHosts.map((host) => `http://${host}/*`)]

export function isProviderOrigin(url: URL): boolean {
  return (
    url.protocol === 'https:' || (url.protocol === 'http:' && localHosts.includes(url.hostname))
  )
}

const [loopbackName] = localHosts
const loopbackHosts = [...localHosts, '[::1]']

// Whether a page at this origin is one the server serves. A name with a dot after it is the same
// host and another origin, and a server at one loopback name answers at each of them.
export function isServerOrigin(origin: string, serverUrl: string): boolean {
  return serverOf(origin) === serverOf(serverUrl)
}

function serverOf(address: string): string {
  const { protocol, hostname, port } = new URL(address)
  const host = hostname.replace(/\.+$/, '')

  return `${protocol}//${loopbackHosts.includes(host) ? loopbackName : host}:${port}`
}
