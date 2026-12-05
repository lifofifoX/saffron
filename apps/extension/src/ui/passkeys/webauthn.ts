import { prfSaltLength } from '@saffron/vault/rules'
import type { PasskeyEnrollmentRequest, PasskeySummary } from '../../shared/wallet-types'
import { enrolledPasskeyLabel } from './labels'

type PrfResults = { enabled?: boolean; results?: { first?: BufferSource } }

export function passkeysSupported(): boolean {
  return typeof PublicKeyCredential !== 'undefined'
}

export async function enrollPasskey(label?: string): Promise<PasskeyEnrollmentRequest> {
  // Loaded on demand so @scure/base stays out of the initial popup bundle.
  const { base64 } = await import('@scure/base')
  const prfSalt = randomBytes(prfSaltLength)
  const accountName = label?.trim() || 'Saffron'
  const credential = await navigator.credentials.create({
    publicKey: {
      rp: { name: 'Saffron' },
      user: { id: randomBytes(16), name: accountName, displayName: accountName },
      challenge: randomBytes(32),
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: { userVerification: 'required', residentKey: 'preferred' },
      extensions: { prf: { eval: { first: prfSalt } } } as AuthenticationExtensionsClientInputs,
    },
  })

  if (!(credential instanceof PublicKeyCredential)) throw new Error('No passkey was created')

  const created = prfResults(credential)

  // Creation can return an evaluation too. Enrollment uses the following assertion's answer.
  if (created.results?.first) toBytes(created.results.first).fill(0)
  if (created.enabled === false) {
    throw new Error('This authenticator cannot unlock Saffron. Try another passkey.')
  }

  const summary = { credentialId: credential.id, prfSalt: base64.encode(prfSalt) }
  const { prfOutput } = await evaluatePasskey([summary])
  const resolvedLabel =
    label?.trim() ||
    enrolledPasskeyLabel(credential.authenticatorAttachment, transportsOf(credential))

  return { ...summary, prfOutput, label: resolvedLabel }
}

export async function evaluatePasskey(
  passkeys: Pick<PasskeySummary, 'credentialId' | 'prfSalt'>[],
): Promise<{ credentialId: string; prfOutput: string }> {
  const { base64, base64urlnopad } = await import('@scure/base')
  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge: randomBytes(32),
      userVerification: 'required',
      allowCredentials: passkeys.map((passkey) => ({
        type: 'public-key',
        id: ownedBytes(base64urlnopad.decode(passkey.credentialId)),
      })),
      extensions: {
        prf: {
          evalByCredential: Object.fromEntries(
            passkeys.map((passkey) => [
              passkey.credentialId,
              { first: ownedBytes(base64.decode(passkey.prfSalt)) },
            ]),
          ),
        },
      } as AuthenticationExtensionsClientInputs,
    },
  })

  if (!(assertion instanceof PublicKeyCredential)) throw new Error('No passkey was used')

  const output = prfResults(assertion).results?.first

  if (!output) throw new Error('This authenticator did not return an unlock secret')

  const bytes = toBytes(output)

  try {
    return { credentialId: assertion.id, prfOutput: base64.encode(bytes) }
  } finally {
    bytes.fill(0)
  }
}

function transportsOf(credential: PublicKeyCredential): string[] {
  const response = credential.response

  if ('getTransports' in response && typeof response.getTransports === 'function') {
    return response.getTransports()
  }

  return []
}

function prfResults(credential: PublicKeyCredential): PrfResults {
  const results = credential.getClientExtensionResults() as { prf?: PrfResults }

  return results.prf ?? {}
}

function toBytes(source: BufferSource): Uint8Array {
  if (source instanceof ArrayBuffer) return new Uint8Array(source)

  return new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
}

function ownedBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(bytes)
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(length))
}
