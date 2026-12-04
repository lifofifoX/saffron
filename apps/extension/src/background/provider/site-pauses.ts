import { sessionKeys } from '../../shared/storage-keys'
import { readStorage, updateSession } from '../storage/extension-storage'

export const sitePauseMilliseconds = 60_000

export const pausedSiteMessage =
  'You paused requests from this site in Saffron. Try again in a minute.'

// Kept in session storage: the service worker may sleep within the minute.
export async function isPaused(origin: string): Promise<boolean> {
  const pausedUntil = (await pausedSites())[origin]

  return typeof pausedUntil === 'number' && Date.now() < pausedUntil
}

export async function pauseSite(origin: string): Promise<void> {
  await updateSession<Record<string, number>>(sessionKeys.sitePauses, (records) => ({
    ...records,
    [origin]: Date.now() + sitePauseMilliseconds,
  }))
}

async function pausedSites(): Promise<Record<string, number>> {
  return (await readStorage<Record<string, number>>('session', sessionKeys.sitePauses)) ?? {}
}
