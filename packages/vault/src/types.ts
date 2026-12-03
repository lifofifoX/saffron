export type KdfParameters = {
  algorithm: 'argon2id'
  memoryKibibytes: number
  iterations: number
  parallelism: number
  salt: string
}

export type KdfSettings = Omit<KdfParameters, 'salt'>

export type SealedBox = { nonce: string; ciphertext: string }

export type PasswordEnvelope = { kdf: KdfParameters; wrappedDataKey: SealedBox }

export type PasskeyEnvelope = {
  credentialId: string // base64url, as WebAuthn reports it
  prfSalt: string // base64; the caller passes the decoded bytes as the PRF `eval.first` input
  label: string
  createdAt: number
  wrappedDataKey: SealedBox
}

export type PasskeyEnrollment = {
  credentialId: string
  prfSalt: string
  prfOutput: Uint8Array
  label: string
}

export type VaultRecord = {
  format: 'saffron-vault'
  version: 1
  vaultId: string
  password: PasswordEnvelope | null
  passkeys: PasskeyEnvelope[]
}
