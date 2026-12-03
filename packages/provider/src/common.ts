// The common methods: the names and arguments ordinals sites already call on browser wallets.

// Saffron runs mainnet. The regtest names are what the builds its own tests run answer.
export type CommonNetwork = 'livenet' | 'regtest'

export type ChainEnum = 'BITCOIN_MAINNET' | 'BITCOIN_REGTEST'

export type ProviderChain = { enum: ChainEnum; name: string; network: CommonNetwork }

export type AddressPurpose = 'ordinals' | 'payment'

export type ProviderAddress = { address: string; publicKey: string; purpose: AddressPurpose }

// SATS.
export type Balance = { confirmed: number; unconfirmed: number; total: number }

// SATS. unavailable is what a send doesn't spend now: protected, pending or dust.
export type BalanceV2 = { available: number; unavailable: number; total: number }

export type ProviderInscription = {
  inscriptionId: string
  inscriptionNumber: number | null
  address: string
  output: string // txid:vout of the coin that carries it
  outputValue: number
  contentType: string | null
  content: string // its content on Saffron's built-in ord server, whatever server the wallet reads
  preview: string // ord's preview page for it, on that server too
}

export type InscriptionPage = { list: ProviderInscription[]; total: number }

// ecdsa: Bitcoin Core's signmessage form, with the compressed key's P2PKH header for every address. bip322-simple: the witness
// alone, base64, as sites expect.
export type MessageType = 'ecdsa' | 'bip322-simple'

export type SiteMessage = { text: string; type?: MessageType }

// One entry of toSignInputs. Saffron signs its own coins on their key path only, so it refuses
// disableTweakSigner, tapLeafHashToSign and useTweakedSigner: false.
export type SignInput = {
  index: number
  address?: string
  publicKey?: string
  sighashTypes?: number[]
  useTweakedSigner?: boolean
  disableTweakSigner?: boolean
  tapLeafHashToSign?: string
}

export type SignPsbtOptions = { autoFinalized?: boolean; toSignInputs?: SignInput[] }

// A fee rate in sat/vB; without one, Saffron pays its middle estimate. Saffron adds no OP_RETURN,
// so it refuses the options memo and memos.
export type SendOptions = { feeRate?: number }

export type ProviderUtxo = {
  txid: string
  vout: number
  satoshis: number
  scriptPk: string
  address: string
  pubkey: string // 33-byte compressed, hex
}

export type CommonRequests = {
  requestAccounts(): Promise<string[]>
  getAccounts(): Promise<string[]>
  disconnect(): Promise<null>
  getNetwork(): Promise<CommonNetwork>
  switchNetwork(network: CommonNetwork): Promise<CommonNetwork>
  getChain(): Promise<ProviderChain>
  switchChain(chain: ChainEnum): Promise<ProviderChain>
  getPublicKey(): Promise<string>
  getAddresses(): Promise<ProviderAddress[]>
  getBalance(): Promise<Balance>
  getBalanceV2(): Promise<BalanceV2>
  getInscriptions(cursor?: number, size?: number): Promise<InscriptionPage>
  getBitcoinUtxos(cursor?: number, size?: number): Promise<ProviderUtxo[]>
  getVersion(): Promise<string>
  signMessage(text: string, type?: MessageType): Promise<string>
  multiSignMessage(messages: SiteMessage[]): Promise<string[]>
  signPsbt(psbt: string, options?: SignPsbtOptions): Promise<string>
  signPsbts(psbts: string[], options?: SignPsbtOptions[]): Promise<string[]>
  pushTx(options: { rawtx: string }): Promise<string>
  pushPsbt(psbt: string): Promise<string>
  sendBitcoin(toAddress: string, satoshis: number, options?: SendOptions): Promise<string>
  sendInscription(
    address: string,
    inscriptionId: string,
    options?: SendOptions,
  ): Promise<{ txid: string }>
}

// What each method's arguments are called on the way to Saffron, in order.
export const commonParameters: { [Method in keyof CommonRequests]: readonly string[] } = {
  requestAccounts: [],
  getAccounts: [],
  disconnect: [],
  getNetwork: [],
  switchNetwork: ['network'],
  getChain: [],
  switchChain: ['chain'],
  getPublicKey: [],
  getAddresses: [],
  getBalance: [],
  getBalanceV2: [],
  getInscriptions: ['cursor', 'size'],
  getBitcoinUtxos: ['cursor', 'size'],
  getVersion: [],
  signMessage: ['text', 'type'],
  multiSignMessage: ['messages'],
  signPsbt: ['psbt', 'options'],
  signPsbts: ['psbts', 'options'],
  pushTx: ['options'],
  pushPsbt: ['psbt'],
  sendBitcoin: ['toAddress', 'satoshis', 'options'],
  sendInscription: ['address', 'inscriptionId', 'options'],
}
