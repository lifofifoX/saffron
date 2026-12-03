import type { ProviderEventName } from '@saffron/provider'
import { type Browser, browser } from 'wxt/browser'
import type { SiteEvent } from '../../provider/provider-messages'
import { sessionKeys } from '../../shared/storage-keys'
import { readStorage, updateSession } from '../storage/extension-storage'

type SiteDocument = { tabId: number; origin: string }
type Documents = Record<string, SiteDocument>

// The pages that called Saffron, so events reach them. Chrome names each document, and a page
// that navigates is a new one, so an event never reaches another site in the same tab. The
// provider runs only in a tab's top frame, so a tab's new document replaces the one before.
export async function recordDocument(
  sender: Browser.runtime.MessageSender | undefined,
  origin: string,
): Promise<void> {
  const documentId = sender?.documentId
  const tabId = sender?.tab?.id

  if (!documentId || tabId === undefined) return
  if ((await documents())[documentId]?.origin === origin) return

  await updateSession<Documents>(sessionKeys.siteDocuments, (current) => ({
    ...outsideTab(current, tabId),
    [documentId]: { tabId, origin },
  }))
}

export async function tabClosed(tabId: number): Promise<void> {
  if (!Object.values(await documents()).some((document) => document.tabId === tabId)) return

  await updateSession<Documents>(sessionKeys.siteDocuments, (current) => outsideTab(current, tabId))
}

export async function emitToSites(
  audience: ReadonlySet<string> | (() => Promise<ReadonlySet<string>>),
  event: ProviderEventName,
  values: unknown[],
): Promise<void> {
  const gone: string[] = []
  const entries = Object.entries(await documents())
  const origins = typeof audience === 'function' ? await audience() : audience
  const sends = entries
    .filter(([, document]) => origins.has(document.origin))
    .map(async ([documentId, { tabId, origin }]) => {
      const message: SiteEvent = { target: 'saffron-site-event', origin, event, values }

      await browser.tabs.sendMessage(tabId, message, { documentId }).catch(() => {
        gone.push(documentId)
      })
    })

  await Promise.all(sends)

  if (gone.length === 0) return

  await updateSession<Documents>(sessionKeys.siteDocuments, (current) =>
    Object.fromEntries(Object.entries(current ?? {}).filter(([id]) => !gone.includes(id))),
  )
}

function outsideTab(current: Documents | null, tabId: number): Documents {
  return Object.fromEntries(
    Object.entries(current ?? {}).filter(([, document]) => document.tabId !== tabId),
  )
}

async function documents(): Promise<Documents> {
  return (await readStorage<Documents>('session', sessionKeys.siteDocuments)) ?? {}
}
