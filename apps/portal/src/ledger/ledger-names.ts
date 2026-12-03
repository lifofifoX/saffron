// The Ledger shows a registered wallet's name and refuses one that isn't 1 to 64 printable ASCII
// characters, so the wallet's name is fitted to that. The name is part of what the device signs
// off on, so every browser fits it the same way.
const maximumLength = 64

export function ledgerWalletName(walletName: string): string {
  const fitted = walletName
    .normalize('NFKD')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maximumLength)
    .trim()

  return fitted || 'Saffron wallet'
}
