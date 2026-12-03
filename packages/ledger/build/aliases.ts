import { fileURLToPath } from 'node:url'

// Every bundle that loads @ledgerhq/ledger-bitcoin swaps out the descriptor library it re-checks
// addresses with (see the stub for why), and the curve library it hands only to that one.
export const ledgerAliases = {
  '@bitcoinerlab/descriptors': fileURLToPath(
    new URL('./without-third-party-descriptors.ts', import.meta.url),
  ),
  '@bitcoinerlab/secp256k1': fileURLToPath(
    new URL('./without-third-party-curves.ts', import.meta.url),
  ),
}
