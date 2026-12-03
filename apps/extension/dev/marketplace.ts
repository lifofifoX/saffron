import type { ProviderInscription, SaffronProvider } from '@saffron/provider'
import { hex } from '@scure/base'
import { Address, OutScript, SigHash, Transaction } from '@scure/btc-signer'

// An ord.net-style marketplace on regtest, built only on window.saffron, as a site would: the
// seller lists with SIGHASH_SINGLE|ANYONECANPAY, a buyer completes the listing with two 600-sat
// bump coins, and an offer is a buyer's signed funding the seller completes (ord issue #2706).

export type OfferedCoin = { output: string; value: number; address: string }

const regtest = { bech32: 'bcrt', pubKeyHash: 0x6f, scriptHash: 0xc4, wif: 0xef }
const bumpValue = 600n

function scriptOf(address: string): Uint8Array {
  return OutScript.encode(Address(regtest).decode(address))
}

function pay(transaction: Transaction, address: string, value: bigint): void {
  transaction.addOutput({ script: scriptOf(address), amount: value })
}

function coinInput(output: string, value: bigint, address: string, fields = {}) {
  const [txid = '', vout = '0'] = output.split(':')

  return {
    txid,
    index: Number(vout),
    witnessUtxo: { script: scriptOf(address), amount: value },
    ...fields,
  }
}

async function paymentAddress(saffron: SaffronProvider): Promise<string> {
  const payment = (await saffron.getAddresses()).find(({ purpose }) => purpose === 'payment')

  if (!payment) throw new Error('Saffron gave no payment address')

  return payment.address
}

async function fundingCoin(
  saffron: SaffronProvider,
  skip: (satoshis: number) => boolean = () => false,
) {
  const coins = (await saffron.getBitcoinUtxos(0, 100)).filter(({ satoshis }) => !skip(satoshis))
  const [largest] = coins.sort((first, second) => second.satoshis - first.satoshis)

  if (!largest) throw new Error('No coin to pay with')

  return largest
}

async function inscriptionNamed(
  saffron: SaffronProvider,
  id: string,
): Promise<ProviderInscription> {
  const found = (await saffron.getInscriptions(0, 100)).list.find(
    ({ inscriptionId }) => inscriptionId === id,
  )

  if (!found) throw new Error(`Saffron doesn't hold ${id}`)

  return found
}

async function signAndPush(
  saffron: SaffronProvider,
  psbt: string,
  options = {},
): Promise<{ txid: string }> {
  const signed = await saffron.signPsbt(psbt, { autoFinalized: true, ...options })

  return { txid: await saffron.pushPsbt(signed) }
}

// Two 600-sat coins at the payment address, which a buy spends first.
export async function prepareBumps(
  saffron: SaffronProvider,
  fee: number,
): Promise<{ txid: string }> {
  const coin = await fundingCoin(saffron)
  const payment = await paymentAddress(saffron)
  const transaction = new Transaction()

  transaction.addInput(coinInput(`${coin.txid}:${coin.vout}`, BigInt(coin.satoshis), coin.address))
  pay(transaction, payment, bumpValue)
  pay(transaction, payment, bumpValue)
  pay(transaction, payment, BigInt(coin.satoshis) - 2n * bumpValue - BigInt(fee))

  return signAndPush(saffron, hex.encode(transaction.toPSBT()))
}

export async function list(
  saffron: SaffronProvider,
  inscriptionId: string,
  price: number,
): Promise<{ psbt: string }> {
  const inscription = await inscriptionNamed(saffron, inscriptionId)
  const transaction = new Transaction()

  transaction.addInput(
    coinInput(inscription.output, BigInt(inscription.outputValue), inscription.address, {
      sighashType: SigHash.SINGLE_ANYONECANPAY,
    }),
  )
  pay(transaction, await paymentAddress(saffron), BigInt(price))

  const psbt = await saffron.signPsbt(hex.encode(transaction.toPSBT()), {
    autoFinalized: true,
    toSignInputs: [
      { index: 0, address: inscription.address, sighashTypes: [SigHash.SINGLE_ANYONECANPAY] },
    ],
  })

  return { psbt }
}

// Bumps to the payment address, the inscription to the ordinals address, the seller's price at the
// listing's own index, change last.
export async function buy(
  saffron: SaffronProvider,
  listing: string,
  fee: number,
): Promise<{ txid: string }> {
  const listed = Transaction.fromPSBT(hex.decode(listing))
  const { finalScriptWitness, ...sellerInput } = listed.getInput(0)
  const postage = sellerInput.witnessUtxo?.amount ?? 0n
  const price = listed.getOutput(0).amount ?? 0n
  const coins = await saffron.getBitcoinUtxos(0, 100)
  const bumps = coins.filter(({ satoshis }) => BigInt(satoshis) === bumpValue).slice(0, 2)
  const funding = await fundingCoin(saffron, (satoshis) => BigInt(satoshis) === bumpValue)
  const [ordinals] = await saffron.getAccounts()
  const payment = await paymentAddress(saffron)

  if (bumps.length < 2) throw new Error('Prepare two bump coins first')
  if (!ordinals) throw new Error('Connect first')

  const transaction = new Transaction()

  pay(transaction, payment, 2n * bumpValue)
  pay(transaction, ordinals, postage)
  transaction.addOutput(listed.getOutput(0))
  pay(transaction, payment, BigInt(funding.satoshis) - price - BigInt(fee))

  for (const bump of bumps) {
    transaction.addInput(coinInput(`${bump.txid}:${bump.vout}`, bumpValue, bump.address))
  }

  transaction.addInput(sellerInput)
  transaction.addInput(
    coinInput(`${funding.txid}:${funding.vout}`, BigInt(funding.satoshis), funding.address),
  )

  if (finalScriptWitness) transaction.updateInput(2, { finalScriptWitness }, true)

  return signAndPush(saffron, hex.encode(transaction.toPSBT()))
}

// The buyer signs its funding over the whole transaction, which the seller completes.
export async function offer(
  saffron: SaffronProvider,
  coin: OfferedCoin,
  price: number,
  sellerPayment: string,
  fee: number,
): Promise<{ psbt: string }> {
  const funding = await fundingCoin(saffron)
  const [ordinals] = await saffron.getAccounts()

  if (!ordinals) throw new Error('Connect first')

  const transaction = new Transaction()

  transaction.addInput(coinInput(coin.output, BigInt(coin.value), coin.address))
  transaction.addInput(
    coinInput(`${funding.txid}:${funding.vout}`, BigInt(funding.satoshis), funding.address),
  )
  pay(transaction, ordinals, BigInt(coin.value))
  pay(transaction, sellerPayment, BigInt(price))
  pay(
    transaction,
    await paymentAddress(saffron),
    BigInt(funding.satoshis) - BigInt(price) - BigInt(fee),
  )

  const psbt = await saffron.signPsbt(hex.encode(transaction.toPSBT()), {
    autoFinalized: true,
    toSignInputs: [{ index: 1 }],
  })

  return { psbt }
}

export async function accept(saffron: SaffronProvider, offered: string): Promise<{ txid: string }> {
  return signAndPush(saffron, offered, { toSignInputs: [{ index: 0 }] })
}
