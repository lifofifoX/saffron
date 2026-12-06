import { accountId, addressAccount, newSignInChallenge, signInText } from '@saffron/core'
import { portalOrigin } from '../config'
import type { SignedIn, Signer } from '../signers/signer'
import { deleteSession, postSignIn } from './account-api'
import { keepSaffronWallets } from './saffron-wallets'
import { endSession, type PortalSession, startSession } from './session'

// What the signing wallet shows, fresh for each sign-in, for this portal alone.
export function freshSignInText(): string {
  return signInText(newSignInChallenge(portalOrigin(), Date.now()))
}

export async function signInWith(signer: Signer): Promise<void> {
  const text = freshSignInText()

  await finishSignIn(text, await signer.signIn(text))
}

// Any wallet that signs messages: the person signs the text there and pastes the signature.
export async function signInWithSignature(
  text: string,
  address: string,
  signature: string,
): Promise<void> {
  await finishSignIn(text, {
    account: accountId(addressAccount(address.trim())),
    signature: signature.trim(),
    listKey: null,
    fingerprint: null,
    saffronWallets: [],
  })
}

async function finishSignIn(
  text: string,
  { account, signature, listKey, fingerprint, saffronWallets }: SignedIn,
): Promise<void> {
  const { session, expiresAt } = await postSignIn(account, text, signature)

  keepSaffronWallets(account, saffronWallets)
  startSession({ account, session, expiresAt, listKey, fingerprint })
}

// The browser forgets the session whether or not the relay heard: one the relay couldn't be told
// of stays good there until it expires, with nothing left here that holds it.
export async function signOut(session: PortalSession): Promise<void> {
  try {
    await deleteSession(session)
  } finally {
    endSession(session)
  }
}
