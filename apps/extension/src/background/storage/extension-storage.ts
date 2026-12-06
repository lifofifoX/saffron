import { browser } from 'wxt/browser'

type StorageArea = 'local' | 'session'

export const sessionFullMessage = 'This wallet has more data than Saffron can keep.'

const quotaPattern = /quota/i

const sessionUpdates = new Map<string, Promise<unknown>>()

export async function readStorage<Value>(area: StorageArea, key: string): Promise<Value | null> {
  const values = await browser.storage[area].get(key)

  return (values[key] as Value | undefined) ?? null
}

export async function readStorageEntries<Value>(
  area: StorageArea,
  keys: string[],
): Promise<Record<string, Value>> {
  if (keys.length === 0) return {}

  return (await browser.storage[area].get(keys)) as Record<string, Value>
}

export async function writeStorage(area: StorageArea, key: string, value: unknown): Promise<void> {
  await browser.storage[area].set({ [key]: value })
}

// Session storage holds 10 MB, which a wallet with very many coins can outgrow.
export async function writeSession(key: string, value: unknown): Promise<void> {
  try {
    await writeStorage('session', key, value)
  } catch (error) {
    throw isQuotaError(error) ? new Error(sessionFullMessage) : error
  }
}

// One session key's read and write at a time, so two updates can't lose each other's change.
// The callback must return a new value when changing it: returning `current` skips the write.
export function updateSession<Value>(
  key: string,
  update: (current: Readonly<Value> | null) => Value,
): Promise<void> {
  const next = (sessionUpdates.get(key) ?? Promise.resolve()).then(async () => {
    const current = await readStorage<Value>('session', key)
    const updated = update(current)

    if (updated === current) return

    await writeSession(key, updated)
  })

  sessionUpdates.set(
    key,
    next.catch(() => undefined),
  )

  return next
}

// Resolves once every session update queued so far has landed or failed.
export function sessionUpdatesSettled(): Promise<unknown> {
  return Promise.all(sessionUpdates.values())
}

export async function writeStorageEntries(
  area: StorageArea,
  entries: Record<string, unknown>,
): Promise<void> {
  await browser.storage[area].set(entries)
}

export async function storageBytesInUse(area: StorageArea, keys: string[]): Promise<number> {
  if (keys.length === 0) return 0

  return browser.storage[area].getBytesInUse(keys)
}

// Which of the keys an area holds, asked without reading a value, which for a snapshot can be
// megabytes: Chrome counts no bytes for a key it doesn't hold.
export async function storedKeys(area: StorageArea, keys: string[]): Promise<Set<string>> {
  const sizes = await Promise.all(keys.map((key) => browser.storage[area].getBytesInUse(key)))

  return new Set(keys.filter((_, position) => (sizes[position] ?? 0) > 0))
}

export async function removeStorage(area: StorageArea, keys: string | string[]): Promise<void> {
  await browser.storage[area].remove(keys)
}

export async function clearStorage(area: StorageArea): Promise<void> {
  await browser.storage[area].clear()
}

function isQuotaError(error: unknown): boolean {
  return error instanceof Error && quotaPattern.test(error.message)
}
