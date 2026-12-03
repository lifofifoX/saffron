import { signal } from '@preact/signals'
import type { WalletNetwork } from '../../shared/wallet-types'

// The Servers fields while they differ from the servers in use. Chrome closes the popup to ask
// for access to a new host, so popup memory keeps them for the user to save once it opens again.
export type ServerDraft = { network: WalletNetwork; esploraUrl: string; ordUrl: string }

export const serverDraft = signal<ServerDraft | null>(null)
