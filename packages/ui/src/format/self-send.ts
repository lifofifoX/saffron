// Coins a path with a relative lock sends back to its own wallet, to one of its addresses or as
// change, wait out that lock again, so an heir recovering into the wallet is locked out once more.
export function waitsAgain(paysWallet: boolean, older: number | null): boolean {
  return paysWallet && older !== null
}

export const waitsAgainMessage =
  "This wallet's own address. Coins sent back here wait out this path's lock again."

export const changeWaitsAgainMessage =
  "Change goes back to this wallet and waits out this path's lock again."
