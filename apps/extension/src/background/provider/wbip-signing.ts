import {
  type BitcoinNetwork,
  bip322MessageHash,
  legacyMessageHash,
  networks,
  signsBip322,
} from '@saffron/core'
import type {
  SignInput,
  WbipMessageProtocol,
  WbipMethod,
  WbipSignedMessage,
} from '@saffron/provider'
import { hex } from '@scure/base'
import type { MessageToSign } from '../services/message-signing'
import { loadSettings } from '../services/settings'
import { requireKeyWalletUnlessLocked } from './connections'
import { maximumMessages, messageOf, signMessagesForSite } from './message-handlers'
import { addressOf, invalidParams, optionsOf, type ProviderHandler } from './provider-params'
import { type SignedForSite, signPsbtsForSite } from './psbt-handlers'
import { checkSignInputCount, maximumToSignInputs, sitePsbtOf } from './psbt-params'
import { sendHandlers } from './send-handlers'

type SigningMethod = Extract<
  WbipMethod,
  'signMessage' | 'signMultipleMessages' | 'signPsbt' | 'sendTransfer' | 'ord_sendInscriptions'
>

type WbipToSign = MessageToSign & { address: string; protocol: WbipMessageProtocol }

const messageTypes = { ECDSA: 'ecdsa', BIP322: 'bip322-simple' } as const

export const wbipSigningHandlers: Record<SigningMethod, ProviderHandler> = {
  signMessage: async (origin, params, requesterGone) =>
    (await signForSite(origin, [params], requesterGone))[0]?.answer,
  signMultipleMessages: async (origin, params, requesterGone) => {
    if (!Array.isArray(params) || params.length === 0 || params.length > maximumMessages) {
      throw invalidParams(`Pass a list of 1 to ${maximumMessages} messages`)
    }

    return (await signForSite(origin, params, requesterGone)).map(({ text, answer }) => ({
      ...answer,
      message: text,
    }))
  },
  // Saffron finalizes the inputs it signs only when it broadcasts.
  signPsbt: async (origin, params, requesterGone) => {
    const { psbt, signInputs, broadcast = false } = optionsOf(params)

    if (typeof broadcast !== 'boolean') throw invalidParams('broadcast must be true or false')

    const { network } = await loadSettings()
    const readCalls = () => [
      sitePsbtOf(
        psbt,
        {
          autoFinalized: broadcast,
          toSignInputs: signInputs === undefined ? undefined : toSignInputsOf(signInputs),
        },
        networks[network],
      ),
    ]
    const [signed] = await signPsbtsForSite(origin, readCalls, requesterGone, broadcast)
    const { psbt: text, txid } = signed as SignedForSite

    return txid ? { psbt: text, txid } : { psbt: text }
  },
  sendTransfer: async (origin, params, requesterGone) => {
    const { address, amount } = optionsOf(onlyOne(optionsOf(params).recipients, 'recipient'))
    const txid = await sendHandlers.sendBitcoin(
      origin,
      { toAddress: address, satoshis: amount },
      requesterGone,
    )

    return { txid }
  },
  ord_sendInscriptions: async (origin, params, requesterGone) => {
    const { address, inscriptionId } = optionsOf(onlyOne(optionsOf(params).transfers, 'transfer'))

    return sendHandlers.sendInscription(origin, { address, inscriptionId }, requesterGone)
  },
}

// One window for every message, each answered with the hash its protocol signs.
async function signForSite(
  origin: string,
  values: unknown[],
  requesterGone: AbortSignal,
): Promise<{ text: string; answer: WbipSignedMessage }[]> {
  // Before an address is read, so a site hears about its connection first, as without a protocol.
  await requireKeyWalletUnlessLocked(origin)

  const { network } = await loadSettings()
  const messages = values.map((value) => toSignOf(value, networks[network], origin))
  const signatures = await signMessagesForSite(origin, messages, requesterGone)

  return messages.map(({ text, type, address, protocol }, position) => ({
    text,
    answer: {
      signature: signatures[position] as string,
      messageHash: hex.encode(type === 'ecdsa' ? legacyMessageHash(text) : bip322MessageHash(text)),
      address,
      protocol,
    },
  }))
}

// Without a protocol, an address BIP322 signs for gets BIP322, and any other ECDSA.
function toSignOf(value: unknown, network: BitcoinNetwork, origin: string): WbipToSign {
  const { address: given, message, protocol } = optionsOf(value)
  const address = addressOf(given, network, 'address must be a Bitcoin address')

  if (protocol !== undefined && !Object.hasOwn(messageTypes, protocol as string)) {
    throw invalidParams(`protocol must be ${Object.keys(messageTypes).join(' or ')}`)
  }

  const chosen =
    (protocol as WbipMessageProtocol | undefined) ??
    (signsBip322(address, network) ? 'BIP322' : 'ECDSA')

  return {
    ...messageOf({ text: message, type: messageTypes[chosen] }, origin),
    address,
    protocol: chosen,
  }
}

// WBIP's signInputs, input indexes by the address that signs them, as toSignInputs.
function toSignInputsOf(value: unknown): SignInput[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw invalidParams('signInputs must map each address to its input indexes')
  }

  const byAddress = value as Record<string, unknown>
  const groups = []
  let count = 0
  for (const address in byAddress) {
    if (!Object.hasOwn(byAddress, address)) continue
    if (groups.length === maximumToSignInputs) {
      throw invalidParams(`signInputs names at most ${maximumToSignInputs} addresses`)
    }

    const indexes = byAddress[address]
    if (!Array.isArray(indexes)) {
      throw invalidParams(`signInputs gives ${address} no list of input indexes`)
    }

    count += indexes.length
    checkSignInputCount(count)
    groups.push({ address, indexes })
  }

  return groups.flatMap(({ address, indexes }) => indexes.map((index) => ({ index, address })))
}

// Saffron's sends pay one recipient.
function onlyOne(value: unknown, name: string): unknown {
  if (!Array.isArray(value) || value.length !== 1) {
    throw invalidParams(`Saffron sends to one ${name} at a time`)
  }

  return value[0]
}
