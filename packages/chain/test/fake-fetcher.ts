import type { Fetcher } from '../src'

type Route = { status?: number; body: string | object } | { redirect: string } | Error

// Like a browser's fetch, it follows a redirect unless the request says otherwise.
export function fakeFetcher(routes: Record<string, Route>): Fetcher & { requests: string[] } {
  const requests: string[] = []
  const fetcher = async (url: string, init?: RequestInit): Promise<Response> => {
    requests.push(url)

    const route = routes[url]

    if (!route) return new Response('not found', { status: 404 })
    if (route instanceof Error) throw route
    if ('redirect' in route) {
      if (init?.redirect === 'manual') return opaqueRedirect()

      return fetcher(route.redirect, init)
    }

    const body = typeof route.body === 'string' ? route.body : JSON.stringify(route.body)

    return new Response(body, { status: route.status ?? 200 })
  }

  return Object.assign(fetcher, { requests })
}

// What a browser's fetch answers for a redirect it was told not to follow: status 0, no headers and
// no body.
export function opaqueRedirect(): Response {
  return Object.defineProperty(Response.error(), 'type', { value: 'opaqueredirect' })
}
