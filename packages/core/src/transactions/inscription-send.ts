import { parseAddress } from '../addresses/parse'
import type { BitcoinNetwork } from '../networks'
import { outpointOf, type WalletUtxo } from '../utxos/types'
import { dustLimitFor } from './amounts'
import { selectCoins } from './coin-selection'
import { changeOutputs, createPlan, type TransactionPlan } from './plan'

export type InscriptionSendOptions = {
  inscriptionUtxo: WalletUtxo
  spendable: WalletUtxo[]
  keptInputs?: WalletUtxo[] // a replacement spends every coin of the transaction it replaces
  recipient: string
  feeRate: number
  changeAddress: string
  network: BitcoinNetwork
}

export function buildInscriptionSend(options: InscriptionSendOptions): TransactionPlan {
  const { inscriptionUtxo } = options
  const outpoint = outpointOf(inscriptionUtxo)

  if (inscriptionUtxo.inscriptions.length === 0) throw new Error(`${outpoint} has no inscriptions`)

  const recipient = parseAddress(options.recipient, options.network)
  const recipientDustLimit = dustLimitFor(recipient.outputType)

  if (inscriptionUtxo.value < recipientDustLimit) {
    throw new RangeError(
      `This inscription sits on ${inscriptionUtxo.value} SATS, below the ${recipientDustLimit} SATS a ${recipient.outputType} address needs`,
    )
  }

  const kept = (options.keptInputs ?? []).filter((utxo) => outpointOf(utxo) !== outpoint)
  const selection = selectCoins({
    requiredInputs: [inscriptionUtxo, ...kept],
    candidates: options.spendable.filter((utxo) => outpointOf(utxo) !== outpoint),
    outputs: [{ address: recipient.address, value: inscriptionUtxo.value }],
    feeRate: options.feeRate,
    changeAddress: options.changeAddress,
    network: options.network,
  })

  return createPlan({
    inputs: selection.inputs,
    outputs: [
      { address: recipient.address, value: inscriptionUtxo.value, kind: 'inscription' },
      ...changeOutputs(selection.change, options.changeAddress, options.network),
    ],
    feeRate: options.feeRate,
    virtualSize: selection.virtualSize,
    network: options.network,
  })
}
