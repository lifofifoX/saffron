import { providerErrorCodes } from '@saffron/provider'
import { browser } from 'wxt/browser'
import {
  isPageRequest,
  isSiteEvent,
  type PageEvent,
  type PageResponse,
  type ProviderAnswer,
  type ProviderCall,
  providerPortName,
} from './provider-messages'

const stoppedAnswer: ProviderAnswer = {
  ok: false,
  error: {
    code: providerErrorCodes.internal,
    message: 'Saffron stopped before answering. Try again.',
  },
}

// Carries each call from the page to the service worker on a port of its own, which stays open
// while the user decides. Closing the tab closes the port, and Saffron drops the request.
export function startBridge(): void {
  relayEvents()
  window.addEventListener('message', (event) => {
    if (event.source !== window || !isPageRequest(event.data)) return

    const { id, method, params } = event.data
    const call: ProviderCall = { method, params }
    let answered = false

    const respond = (answer: ProviderAnswer) => {
      const response: PageResponse = { ...answer, target: 'saffron-page', id }

      answered = true
      window.postMessage(response, window.location.origin)
    }

    whenShown().then(() => {
      try {
        const port = browser.runtime.connect({ name: providerPortName })

        port.onMessage.addListener((answer: ProviderAnswer) => {
          respond(answer)
          port.disconnect()
        })
        port.onDisconnect.addListener(() => {
          if (!answered) respond(stoppedAnswer)
        })
        port.postMessage(call)
      } catch {
        respond(stoppedAnswer)
      }
    })
  })
}

// Chrome may prerender a page before the user opens it, and until then it isn't the tab's top
// frame, which alone may call Saffron. So a prerendered page's calls wait until it is shown.
function whenShown(): Promise<void> {
  if (!(document as Document & { prerendering?: boolean }).prerendering) return Promise.resolve()

  return new Promise((resolve) => {
    document.addEventListener('prerenderingchange', () => resolve(), { once: true })
  })
}

// Events come from Saffron itself, for this document. The page may have moved to another site of
// the same tab meanwhile, so an event passes only on the site it is for.
function relayEvents(): void {
  browser.runtime.onMessage.addListener((message: unknown, sender) => {
    if (sender.id !== browser.runtime.id || sender.tab || !isSiteEvent(message)) return
    if (message.origin !== window.location.origin) return

    const event: PageEvent = {
      target: 'saffron-page-event',
      event: message.event,
      values: message.values,
    }

    window.postMessage(event, window.location.origin)
  })
}
