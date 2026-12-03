// An extended private key as one base58 word: BIP32's xprv and tprv, and SLIP-132's yprv, zprv,
// Yprv, Zprv, uprv, vprv, Uprv and Vprv.
const extendedPrivateKey = /(?<![1-9A-HJ-NP-Za-km-z])[tuvxyzUVYZ]prv[1-9A-HJ-NP-Za-km-z]{100,}/

export const privateKeyMessage =
  'This has an extended private key in it (xprv or tprv). Use public keys only: export it again without private keys.'

// No private key enters the engine, so text holding one is refused first, without repeating it.
export function refusePrivateKeys(...texts: string[]): void {
  if (texts.some((text) => extendedPrivateKey.test(text))) throw new Error(privateKeyMessage)
}
