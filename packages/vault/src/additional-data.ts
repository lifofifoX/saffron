const prefix = 'saffron-vault:v1'

export function passwordAdditionalData(vaultId: string): string {
  return `${prefix}:${vaultId}:password`
}

export function passkeyAdditionalData(vaultId: string, credentialId: string): string {
  return `${prefix}:${vaultId}:passkey:${credentialId}`
}

export function passkeyKeyInfo(vaultId: string, credentialId: string): string {
  return `saffron-vault-passkey:v1:${vaultId}:${credentialId}`
}

export function dataAdditionalData(vaultId: string, purpose: string): string {
  return `${prefix}:${vaultId}:data:${purpose}`
}
