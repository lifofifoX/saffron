import type { KdfSettings, PasswordEnvelope, VaultRecord } from '../src'

export const fastKdf: KdfSettings = {
  algorithm: 'argon2id',
  memoryKibibytes: 8192,
  iterations: 1,
  parallelism: 1,
}

export const password = 'correct horse battery'

export function randomPrfOutput(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(32))
}

export function randomPrfSalt(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
}

export function randomCredentialId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))

  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
}

export function requirePassword(record: VaultRecord): PasswordEnvelope {
  if (!record.password) throw new Error('Expected a password envelope')

  return record.password
}

export function flipFirstByte(base64: string): string {
  const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))

  bytes[0] = (bytes[0] ?? 0) ^ 1

  return btoa(String.fromCharCode(...bytes))
}
