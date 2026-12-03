import { networks, signBip322Witness, signLegacyMessage } from '@saffron/core'
import type { MessageType } from '@saffron/provider'
import type { WalletNetwork } from '../../shared/wallet-types'
import type { WalletRecord } from '../state/wallet-state'
import { requireSameSession } from './session'
import { addressKey } from './signing-keys'
import type { WalletAddress } from './wallet-addresses'

// address: the one the site asked to sign with, when it named one.
export type MessageToSign = { text: string; type: MessageType; address?: string }

export async function signMessages(
  record: WalletRecord,
  address: WalletAddress,
  network: WalletNetwork,
  messages: readonly MessageToSign[],
  lockedSince: () => boolean,
): Promise<string[]> {
  const privateKey = await addressKey(record, address)

  try {
    requireSameSession(lockedSince)
    return messages.map(({ text, type }) =>
      type === 'ecdsa'
        ? signLegacyMessage(text, privateKey)
        : signBip322Witness({
            message: text,
            address: address.address,
            privateKey,
            network: networks[network],
          }),
    )
  } finally {
    privateKey.fill(0)
  }
}
