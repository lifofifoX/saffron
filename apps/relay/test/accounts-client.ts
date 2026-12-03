import { schnorr } from '@noble/curves/secp256k1.js'
import { accountId, newSignInChallenge, signInText, signSignIn } from '@saffron/core'
import { hex } from '@scure/base'
import { accountPath, type SignInAnswer } from '../src/protocol'

// The origin wrangler.jsonc names as the portal.
export const portalOrigin = 'http://127.0.0.1:5174'

export type Member = { account: string; session: string; privateKey: Uint8Array }

export function newAccount(): { account: string; privateKey: Uint8Array } {
  const privateKey = schnorr.utils.randomSecretKey()

  return {
    account: accountId({
      kind: 'saffron',
      publicKey: hex.encode(schnorr.getPublicKey(privateKey)),
    }),
    privateKey,
  }
}

export function signInBody(privateKey: Uint8Array, origin = portalOrigin, at = Date.now()) {
  const text = signInText(newSignInChallenge(origin, at))

  return { text, signature: signSignIn(text, privateKey) }
}

export function relayFetch(baseUrl: URL, path: string, init?: RequestInit): Promise<Response> {
  return fetch(new URL(path, baseUrl), init)
}

export function postSignIn(baseUrl: URL, account: string, body: unknown): Promise<Response> {
  return relayFetch(baseUrl, accountPath(account, 'sessions'), {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export async function signedInMember(baseUrl: URL): Promise<Member> {
  const { account, privateKey } = newAccount()
  const answer = await postSignIn(baseUrl, account, signInBody(privateKey))

  if (answer.status !== 200) throw new Error(`Sign-in failed: ${await answer.text()}`)

  const { session } = (await answer.json()) as SignInAnswer

  return { account, session, privateKey }
}
