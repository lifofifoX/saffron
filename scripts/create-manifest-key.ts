import { createHash, generateKeyPairSync } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const keysDirectory = resolve(import.meta.dirname, '../.keys')
const privateKeyFile = resolve(keysDirectory, 'manifest-key.pem')
const publicKeyFile = resolve(keysDirectory, 'manifest-public-key.txt')

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'der' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
})

mkdirSync(keysDirectory, { recursive: true, mode: 0o700 })

// 'wx' refuses a key that is already there, even one another run wrote while this one made its own.
try {
  writeFileSync(privateKeyFile, privateKey, { mode: 0o600, flag: 'wx' })
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error

  console.error(`${privateKeyFile} already exists. Delete it only if you want a new extension ID.`)
  process.exit(1)
}

writeFileSync(publicKeyFile, publicKey.toString('base64'))

console.log(`Extension ID: ${extensionId(publicKey)}`)
console.log(`Private key: ${privateKeyFile} (store it in your password manager; never commit it)`)
console.log(`Public key: ${publicKeyFile} (wxt.config.ts pins it into the manifest)`)

function extensionId(publicKeyDer: Buffer): string {
  const digest = createHash('sha256').update(publicKeyDer).digest('hex').slice(0, 32)

  return [...digest]
    .map((character) => String.fromCharCode('a'.charCodeAt(0) + Number.parseInt(character, 16)))
    .join('')
}
