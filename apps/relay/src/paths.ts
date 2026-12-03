import { backupsPrefix } from '@saffron/chain/backups-prefix'

// What the relay answers, by path prefix, at the portal's own origin: one Worker serves both, and
// the portal's files at every other path. wrangler.jsonc runs the Worker first on these, and the
// portal's dev server passes them on to the local relay. Node loads this file as it is for that
// server's Vite config, so the list is apart from the protocol and all that it imports.
export const relayPaths = ['/events/', '/accounts/', backupsPrefix] as const
