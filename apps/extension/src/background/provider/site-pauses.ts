import { sessionKeys } from '../../shared/storage-keys'
import { readStorage, updateSession } from '../storage/extension-storage'

type SiteRecord = { dismissedAt: number | null; pausedUntil: number | null }

const unknownSite: SiteRecord = { dismissedAt: null, pausedUntil: null }

export const sitePauseMilliseconds = 60_000

export const pausedSiteMessage =
  'You paused requests from this site in Saffron. Try again in a minute.'

// Kept in session storage: the service worker may sleep within the minute.
export async function isPaused(origin: string): Promise<boolean> {
  const { pausedUntil } = await siteRecord(origin)

  return pausedUntil !== null && Date.now() < pausedUntil
}

// A site that asks again within a minute of being turned away can be paused for a minute.
export async function askedAgain(origin: string): Promise<boolean> {
  const { dismissedAt } = await siteRecord(origin)

  return dismissedAt !== null && Date.now() - dismissedAt < sitePauseMilliseconds
}

export async function recordDismissal(origin: string): Promise<void> {
  await updateSite(origin, (record) => ({ ...record, dismissedAt: Date.now() }))
}

export async function pauseSite(origin: string): Promise<void> {
  await updateSite(origin, (record) => ({
    ...record,
    pausedUntil: Date.now() + sitePauseMilliseconds,
  }))
}

async function siteRecord(origin: string): Promise<SiteRecord> {
  return (await siteRecords())[origin] ?? unknownSite
}

async function updateSite(
  origin: string,
  update: (record: SiteRecord) => SiteRecord,
): Promise<void> {
  await updateSession<Record<string, SiteRecord>>(sessionKeys.sitePauses, (records) => ({
    ...records,
    [origin]: update(records?.[origin] ?? unknownSite),
  }))
}

async function siteRecords(): Promise<Record<string, SiteRecord>> {
  return (await readStorage<Record<string, SiteRecord>>('session', sessionKeys.sitePauses)) ?? {}
}
