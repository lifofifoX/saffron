import { signal } from '@preact/signals'

// The wallet whose page shows, under the name its own setup gives it. The bar names a wallet from
// the account's list, and this one while the list doesn't have it: as it is added, or when adding
// it failed.
export const openWallet = signal<{ walletId: string; name: string } | null>(null)
