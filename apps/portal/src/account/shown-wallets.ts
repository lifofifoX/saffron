import { computed } from '@preact/signals'
import type { MiniscriptNetwork } from '@saffron/miniscript'
import { type SaffronWallet, saffronWallets } from './saffron-wallets'
import { type ListedWallet, walletList } from './wallet-list'

// What the start page shows: the account's list, then Saffron's wallets with an invite link here that
// aren't on it yet, then Saffron's wallets with none, to set up. A listed wallet with every key in
// has its network, and can be set up again if the relay no longer has it.
export type ShownWallet =
  | {
      kind: 'here'
      secret: string
      name: string
      network: MiniscriptNetwork | null
      saffronWalletId: string | null
    }
  | { kind: 'saffron'; saffronWalletId: string; name: string }

export const shownWallets = computed(() => mergedWallets(walletList.value, saffronWallets.value))

export function mergedWallets(
  listed: readonly ListedWallet[],
  saffron: readonly SaffronWallet[],
): ShownWallet[] {
  const listedSecrets = new Set(listed.map((wallet) => wallet.secret))
  const saffronOf = (secret: string) =>
    saffron.find((wallet) => wallet.secret === secret)?.saffronWalletId ?? null

  return [
    ...listed.map(({ secret, name, backup }) => ({
      kind: 'here' as const,
      secret,
      name,
      network: backup?.network ?? null,
      saffronWalletId: saffronOf(secret),
    })),
    ...saffron.flatMap(({ saffronWalletId, name, secret }) =>
      secret && !listedSecrets.has(secret)
        ? [{ kind: 'here' as const, secret, name, network: null, saffronWalletId }]
        : [],
    ),
    ...saffron.flatMap(({ saffronWalletId, name, secret }) =>
      secret ? [] : [{ kind: 'saffron' as const, saffronWalletId, name }],
    ),
  ]
}
