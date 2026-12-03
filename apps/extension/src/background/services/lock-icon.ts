import { browser } from 'wxt/browser'
import { sessionKeys } from '../../shared/storage-keys'
import { readStorage } from '../storage/extension-storage'

const toolbarIcons = { 16: '/icon/16.png', 32: '/icon/32.png' } as const
const lockedToolbarIcons = { 16: '/icon-locked/16.png', 32: '/icon-locked/32.png' } as const

// While Saffron is locked its toolbar icon is grey and faded, so a glance tells whether it's open.
export async function showLockState(): Promise<void> {
  const unlocked = (await readStorage<string>('session', sessionKeys.dataKey)) !== null

  await Promise.all([
    browser.action.setTitle({ title: unlocked ? 'Saffron' : 'Saffron (locked)' }),
    browser.action.setIcon({ path: unlocked ? toolbarIcons : lockedToolbarIcons }),
  ])
}
