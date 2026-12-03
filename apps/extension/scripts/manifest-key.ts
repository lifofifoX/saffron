import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const publicKeyFile = resolve(import.meta.dirname, '../../../.keys/manifest-public-key.txt')

export const missingManifestKeyMessage =
  'Create the manifest key first: pnpm manifest-key. Without it the extension ID follows the folder the build is loaded from.'

// The public key that pins the extension ID: the environment's, else the one `pnpm manifest-key`
// wrote.
export function manifestPublicKey(
  environment: NodeJS.ProcessEnv = process.env,
  file = publicKeyFile,
): string | undefined {
  if (environment.SAFFRON_MANIFEST_KEY) return environment.SAFFRON_MANIFEST_KEY
  if (!existsSync(file)) return undefined

  return readFileSync(file, 'utf8').trim()
}

// wxt reads the manifest for its type generation and the unit tests too, which build no extension,
// so the key is required where a build starts, not where the manifest is read.
export function requireManifestKey(key: string | undefined): void {
  if (!key) throw new Error(missingManifestKeyMessage)
}
