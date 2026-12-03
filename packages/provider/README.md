# @saffron/provider

Types and error codes for `window.saffron`, the provider the Saffron wallet injects into web pages.
Saffron's common methods take the names and arguments ordinals sites already call on browser wallets, so a site can pass `window.saffron` to the code it has.

It isn't on npm yet: `pnpm --filter @saffron/provider pack` builds it and writes the tarball to `packages/provider/` in the Saffron repo; install it from there.

```sh
npm install <saffron repo>/packages/provider/saffron-provider-<version>.tgz
```

```ts
import { ProviderError, providerErrorCodes, type SaffronProvider } from '@saffron/provider'

declare global {
  interface Window {
    saffron?: SaffronProvider
  }
}

const saffron = window.saffron

if (saffron) {
  try {
    const [ordinalsAddress] = await saffron.requestAccounts()
    const addresses = await saffron.getAddresses() // ordinals and payment addresses
  } catch (error) {
    if ((error as ProviderError).code === providerErrorCodes.userRejected) {
      // The user closed the window or pressed Reject.
    }
  }
}
```

`getWalletInfo()`, Saffron's own, says what the connected wallet is: `{ kind, policy }`, with a miniscript wallet's BIP388 template as `policy`.

`window.saffron.request(method, params)` takes WBIP calls, as connector libraries make them, and resolves to a JSON-RPC 2.0 response; Saffron also lists itself in `window.wbip_providers` and `window.btc_providers`.

The package holds types and constants only: `SaffronProvider`, each method's arguments and results (`WalletInfo` among them), the events, `providerErrorCodes`, `ProviderError`, `commonParameters`, and WBIP's `WbipRequests`, `wbipMethods`, `wbipErrorCodes` and `wbipCodeOf`.
The methods, their approval windows and their rules are in `docs/provider-spec.md`, and `docs/provider-api.md` is the short reference.
