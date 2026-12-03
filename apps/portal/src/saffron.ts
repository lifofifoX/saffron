import type { SaffronProvider } from '@saffron/provider'

const noSaffronMessage = "Saffron isn't in this browser."

export function saffronInBrowser(): SaffronProvider | null {
  return window.saffron?.isSaffron ? window.saffron : null
}

export function requireSaffron(): SaffronProvider {
  const saffron = saffronInBrowser()

  if (!saffron) throw new Error(noSaffronMessage)

  return saffron
}
