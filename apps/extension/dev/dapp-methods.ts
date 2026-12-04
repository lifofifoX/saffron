import type {
  CommonRequests,
  MarketRequests,
  WalletInfoRequests,
  WbipMethod,
  WbipRequests,
} from '@saffron/provider'

type SiteRequests = CommonRequests & WalletInfoRequests & MarketRequests

// Every common method Saffron documents, and its own getWalletInfo, with the arguments the page
// starts with. The type keeps the page in step with @saffron/provider: a new method doesn't build
// until it is here.
export const dappMethods: { [Method in keyof SiteRequests]: Parameters<SiteRequests[Method]> } = {
  requestAccounts: [],
  getAccounts: [],
  disconnect: [],
  getNetwork: [],
  switchNetwork: ['livenet'],
  getChain: [],
  switchChain: ['BITCOIN_MAINNET'],
  getPublicKey: [],
  getAddresses: [],
  getBalance: [],
  getBalanceV2: [],
  getInscriptions: [0, 10],
  getBitcoinUtxos: [0, 10],
  getVersion: [],
  getWalletInfo: [],
  getMarketAccount: [],
  getMarketFundingUtxos: [{ cursor: 0, size: 100 }],
  getMarketDestinations: [{ purpose: 'payout', count: 1 }],
  signMarketMessages: [
    { ordinals: { address: '', message: '' }, payment: { address: '', message: '' } },
  ],
  signMarketPackage: [{ version: 1, kind: 'listing', psbts: [], parents: [] }],
  signMessage: ['Hello from the test dApp', 'ecdsa'],
  multiSignMessage: [
    [
      { text: 'First', type: 'ecdsa' },
      { text: 'Second', type: 'bip322-simple' },
    ],
  ],
  signPsbt: ['', { autoFinalized: true }],
  signPsbts: [[''], [{ autoFinalized: true }]],
  pushTx: [{ rawtx: '' }],
  pushPsbt: [''],
  sendBitcoin: ['', 10_000],
  sendInscription: ['', ''],
}

// Every WBIP method, with the params the page starts with.
export const dappRequests: { [Method in WbipMethod]: WbipRequests[Method]['params'] } = {
  getInfo: null,
  wallet_connect: { addresses: ['ordinals', 'payment'] },
  wallet_getAccount: null,
  wallet_disconnect: null,
  wallet_renouncePermissions: null,
  wallet_getNetwork: null,
  wallet_changeNetwork: { name: 'Mainnet' },
  getAccounts: { purposes: ['ordinals', 'payment'] },
  getAddresses: { purposes: ['ordinals', 'payment'] },
  getBalance: null,
  signMessage: { address: '', message: 'Hello from the test dApp' },
  signMultipleMessages: [
    { address: '', message: 'First', protocol: 'ECDSA' },
    { address: '', message: 'Second', protocol: 'BIP322' },
  ],
  signPsbt: { psbt: '', broadcast: false },
  sendTransfer: { recipients: [{ address: '', amount: 10_000 }] },
  ord_sendInscriptions: { transfers: [{ address: '', inscriptionId: '' }] },
}
