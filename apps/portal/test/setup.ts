import { MemoryStorage } from './memory-storage'

// The session, the wallet list and the wallets opened in a tab read the browser's storage as they
// load.
globalThis.localStorage = new MemoryStorage() as unknown as Storage
globalThis.sessionStorage = new MemoryStorage() as unknown as Storage
