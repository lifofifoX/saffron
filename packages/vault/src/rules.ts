export const minimumPasswordLength = 10
export const prfSaltLength = 32

export function validatePassword(password: string): string | null {
  if ([...password.normalize('NFC')].length < minimumPasswordLength) {
    return `Password must be at least ${minimumPasswordLength} characters`
  }

  return null
}
