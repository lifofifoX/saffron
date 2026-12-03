import { describe, expect, it, vi } from 'vitest'
import { mergedWallets } from '../src/account/shown-wallets'
import { newWalletSecret } from '../src/events/wallet-keys'
import { network } from './wallet-fixtures'

vi.mock('../src/account/account-api', () => ({}))

const vault = { name: 'Vault', network, descriptor: 'tr(…)', keyNames: [], createdAtHeight: 1 }

describe('the wallets the start page shows', () => {
  it("lists the account's, then Saffron's with an invite link here, then Saffron's to set up", () => {
    const [listed, linked, shared] = [newWalletSecret(), newWalletSecret(), newWalletSecret()]

    expect(
      mergedWallets(
        [
          { secret: listed, name: 'Joined', myKeys: [], backup: null },
          { secret: shared, name: 'Vault', myKeys: [], backup: vault },
        ],
        [
          { saffronWalletId: 'new', name: 'Fresh', secret: null, backup: null },
          { saffronWalletId: 'linked', name: 'Treasury', secret: linked, backup: null },
          { saffronWalletId: 'vault', name: 'Vault in Saffron', secret: shared, backup: null },
        ],
      ),
    ).toEqual([
      { kind: 'here', secret: listed, name: 'Joined', network: null, saffronWalletId: null },
      { kind: 'here', secret: shared, name: 'Vault', network, saffronWalletId: 'vault' },
      { kind: 'here', secret: linked, name: 'Treasury', network: null, saffronWalletId: 'linked' },
      { kind: 'saffron', saffronWalletId: 'new', name: 'Fresh' },
    ])
  })
})
