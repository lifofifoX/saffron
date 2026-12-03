export const maximumWalletNameLength = 64
export const walletNameTooLongMessage = `A wallet name can have at most ${maximumWalletNameLength} characters`

// A wallet's name as a file name takes it.
export function fileSafe(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'wallet'
  )
}
