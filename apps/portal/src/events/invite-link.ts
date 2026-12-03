import { portalOrigin } from '../config'

// What a member sends a cosigner, and what Saffron keeps: only the #fragment carries
// the secret, and browsers don't send it to a server.
export function inviteLink(secret: string): string {
  return `${portalOrigin()}/#${secret}`
}

// The text after a link's #, as a member pasted or typed it. One that doesn't decode stays as typed,
// so it reads as an incomplete link rather than a wallet's secret.
export function secretOfHash(hash: string): string {
  try {
    return decodeURIComponent(hash.slice(1))
  } catch {
    return hash.slice(1)
  }
}
