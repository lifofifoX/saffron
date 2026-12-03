import {
  type AddressChain,
  chainIndex,
  type InputSignature,
  networks,
  ordinalsAccountPath,
  paymentAccountPath,
} from '@saffron/core'
import { hex } from '@scure/base'
import { showsSameScript } from './device-address'
import { otherLedgerMessage } from './ledger-errors'
import type { LedgerSession } from './ledger-session'

// A standard wallet's two account keys, as the device writes them: tpub on test networks. Saffron
// keeps them as xpub, and its service worker converts both ways, so the popup needs no key library.
export type LedgerAccountKeys = {
  fingerprint: string
  ordinalsExtendedPublicKey: string
  paymentExtendedPublicKey: string
}

export type StandardLane = 'ordinals' | 'payment'

const laneTemplates = { ordinals: 'tr(@0/**)', payment: 'wpkh(@0/**)' } as const

// Keys at standard paths come without a prompt on the device.
export async function standardAccountKeys({
  client,
  network,
}: LedgerSession): Promise<LedgerAccountKeys> {
  const fingerprint = await client.getMasterFingerprint()
  const ordinalsExtendedPublicKey = await client.getExtendedPubkey(
    ordinalsAccountPath(networks[network]),
    false,
  )
  const paymentExtendedPublicKey = await client.getExtendedPubkey(
    paymentAccountPath(networks[network]),
    false,
  )

  return { fingerprint, ordinalsExtendedPublicKey, paymentExtendedPublicKey }
}

// Shows the address on the device and checks it pays the script Saffron's address pays. The device
// derives it from its own key, which it checks the policy's key against.
export async function showStandardAddress(
  session: LedgerSession,
  keys: LedgerAccountKeys,
  lane: StandardLane,
  chain: AddressChain,
  index: number,
  address: string,
): Promise<void> {
  await checkSameLedger(session, keys)

  const shown = await session.client.getWalletAddress(
    lanePolicy(session, keys, lane),
    null,
    chainIndex(chain),
    index,
    true,
  )
  if (!showsSameScript(shown, address, session.network)) {
    throw new Error(
      `The Ledger shows ${shown}, but Saffron has ${address}. Don't use this address.`,
    )
  }
}

// The address the device derives for this lane, without showing it on the device.
export async function standardAddress(
  session: LedgerSession,
  keys: LedgerAccountKeys,
  lane: StandardLane,
  chain: AddressChain,
  index: number,
): Promise<string> {
  await checkSameLedger(session, keys)

  return session.client.getWalletAddress(
    lanePolicy(session, keys, lane),
    null,
    chainIndex(chain),
    index,
    false,
  )
}

// The app signs one script type at a time, so a send with coins from both lanes takes a pass for
// each, and each pass shows the other's coins as external inputs.
export async function signStandardPsbt(
  session: LedgerSession,
  keys: LedgerAccountKeys,
  psbtBase64: string,
  lanes: readonly StandardLane[],
  passStarted: (lane: StandardLane, position: number) => void = () => {},
): Promise<InputSignature[]> {
  await checkSameLedger(session, keys)

  const signatures: InputSignature[] = []

  for (const [position, lane] of lanes.entries()) {
    passStarted(lane, position)

    const signed = await session.client.signPsbt(psbtBase64, lanePolicy(session, keys, lane), null)

    for (const [inputIndex, partial] of signed) {
      signatures.push({
        inputIndex,
        publicKey: hex.encode(partial.pubkey),
        signature: hex.encode(partial.signature),
      })
    }
  }

  return signatures
}

// A legacy signed message, as Bitcoin Core's signmessage writes it, by the key at this path. The
// device shows the message, or its hash when it's long or not plain text.
export async function signStandardMessage(
  session: LedgerSession,
  keys: LedgerAccountKeys,
  path: string,
  message: string,
): Promise<string> {
  await checkSameLedger(session, keys)

  return session.client.signMessage(Buffer.from(message, 'utf8'), path)
}

async function checkSameLedger(
  { client }: LedgerSession,
  { fingerprint }: LedgerAccountKeys,
): Promise<void> {
  if ((await client.getMasterFingerprint()) !== fingerprint) throw new Error(otherLedgerMessage)
}

function lanePolicy(
  { library, network }: LedgerSession,
  keys: LedgerAccountKeys,
  lane: StandardLane,
) {
  const [path, accountKey] =
    lane === 'ordinals'
      ? [ordinalsAccountPath(networks[network]), keys.ordinalsExtendedPublicKey]
      : [paymentAccountPath(networks[network]), keys.paymentExtendedPublicKey]

  return new library.DefaultWalletPolicy(
    laneTemplates[lane],
    `[${keys.fingerprint}${path.slice(1)}]${accountKey}`,
  )
}
