export class InvalidPasswordError extends Error {
  constructor(message = 'Incorrect password') {
    super(message)
    this.name = 'InvalidPasswordError'
  }
}

export class InvalidPasskeyError extends Error {
  constructor(message = 'This passkey cannot unlock the vault') {
    super(message)
    this.name = 'InvalidPasskeyError'
  }
}

export class TamperedVaultError extends Error {
  constructor(message = 'Vault data is malformed or has been tampered with') {
    super(message)
    this.name = 'TamperedVaultError'
  }
}

export class LastUnlockMethodError extends Error {
  constructor(message = 'The vault must keep at least one unlock method') {
    super(message)
    this.name = 'LastUnlockMethodError'
  }
}
