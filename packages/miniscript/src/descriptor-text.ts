// Saffron's miniscript wallets are Taproot or P2WSH, so their descriptors start with tr( or wsh(.
export function startsAsDescriptor(text: string): boolean {
  return /^(tr|wsh)\(/.test(text)
}
