import type { IconName } from '../icons'
import { type Inscription, inscriptions } from './inscriptions'
import {
  type AddressPrefix,
  address,
  extendedKey,
  fingerprint,
  inscriptionId,
  transaction,
} from './made-up'

export type WalletId = 'savings' | 'treasury'
export type LaneName = 'bitcoin' | 'protected'

export type Coin = {
  address: string
  sats: number
  locked: boolean
  pending: boolean
  confirmations: number
  role: 'payment' | 'change'
  id: string
  output: number
  label?: string
}

export type HeldInscription = Inscription & {
  outpoint: string
  addressIndex: number
  confirmations: number
  label?: string
}

export type PendingSendBump = {
  feeRate: number
  cancellable: boolean
  recipient: string
  amount: number
  fee: number
  change: number
  changeAddress: string
  gift: HeldInscription | null
  spentCoins: Coin[]
  spentInscriptions: HeldInscription[]
}

export type ActivityEntry = {
  sats: number
  id: string
  confirmed: { block: number; time: Date } | null
  direction?: 'received' | 'sent' | 'moved'
  bump?: PendingSendBump
}

export type Cosigner = { name: string; own: boolean; key: string }

export type MiniscriptDetails = {
  parent: WalletId
  policy: string
  scriptType: string
  checksum: string
  script: string
  descriptor: string
  portalHost: string
  onChainBackup: string
  spendPaths: {
    who: string
    when: string | null
    cosigned: { signers: string; cosigners: string; wait: string }
  }[]
  cosigners: Cosigner[]
}

export type Wallet = {
  id: WalletId
  name: string
  fingerprint: string | null
  lanes: LaneName[]
  ordinalsChain: boolean
  prefix: AddressPrefix
  seed: number
  fresh: number // the index of the payment address Receive gives out next
  used: number // how many payment addresses, from the first, have been paid
  protected: { index: number; address: string }[]
  primary: number
  coins: Coin[]
  inscriptions: HeldInscription[]
  activity: ActivityEntry[]
  miniscript: MiniscriptDetails | null
}

type Lane = { name: string; tone: 'bitcoin' | 'ordinals'; mark: IconName; hint: string }

export const lanes: Record<LaneName, Lane> = {
  bitcoin: {
    name: 'Bitcoin',
    tone: 'bitcoin',
    mark: 'bitcoin',
    hint: 'For bitcoin. Use a fresh address each time.',
  },
  protected: {
    name: 'Protected',
    tone: 'ordinals',
    mark: 'shield',
    hint: 'For inscriptions and rare sats.',
  },
}

export const rates = [
  { id: 'slow', name: 'Slow', perByte: 2 },
  { id: 'normal', name: 'Normal', perByte: 5 },
  { id: 'fast', name: 'Fast', perByte: 9 },
] as const

export type RateId = (typeof rates)[number]['id']

export const tip = 979700

const minutesInBlock = 10

function coin(
  coinAddress: string,
  sats: number,
  seed: number,
  output: number,
  confirmations: number,
  label?: string,
): Coin {
  return {
    address: coinAddress,
    sats,
    locked: false,
    pending: false,
    confirmations,
    role: 'payment',
    id: transaction(seed),
    output,
    ...(label ? { label } : {}),
  }
}

// A block comes about every ten minutes, so an entry's block is as far under the tip as it is old.
function confirmed(sats: number, minutesAgo: number, seed: number): ActivityEntry {
  return {
    sats,
    id: transaction(seed),
    confirmed: {
      block: tip - Math.round(minutesAgo / minutesInBlock),
      time: new Date(Date.now() - minutesAgo * 60_000),
    },
  }
}

export function sampleWallets(): Record<WalletId, Wallet> {
  const savingsFingerprint = fingerprint(71)
  const aliceKey = extendedKey(71, savingsFingerprint)
  const bobKey = extendedKey(73)
  const carolKey = extendedKey(75)

  return {
    savings: {
      id: 'savings',
      name: 'Savings',
      fingerprint: savingsFingerprint,
      lanes: ['bitcoin', 'protected'],
      ordinalsChain: true,
      prefix: 'bc1q',
      seed: 500,
      fresh: 4,
      used: 4,
      protected: [{ index: 0, address: address('bc1p', 900) }],
      primary: 0,
      coins: [
        coin(address('bc1q', 500), 25000000, 11, 0, 2310),
        coin(address('bc1q', 501), 12750000, 12, 1, 1170, 'Exchange'),
        coin(address('bc1q', 503), 5050909, 13, 0, 462),
      ],
      inscriptions: inscriptions.map((each, place) => ({
        ...each,
        outpoint: transaction(300 + place),
        addressIndex: 0,
        confirmations: 840 + place * 190,
      })),
      activity: [
        confirmed(1191857, 4620, 21),
        confirmed(-1383, 8760, 22),
        confirmed(10000, 11700, 23),
        confirmed(25000000, 23100, 24),
        confirmed(-1700000, 27720, 25),
      ],
      miniscript: null,
    },
    treasury: {
      id: 'treasury',
      name: 'Treasury',
      fingerprint: null,
      lanes: ['bitcoin', 'protected'],
      ordinalsChain: false,
      prefix: 'bc1p',
      seed: 700,
      fresh: 2,
      used: 2,
      protected: [{ index: 0, address: address('bc1p', 699) }],
      primary: 0,
      coins: [
        coin(address('bc1p', 700), 70000000, 31, 0, 312),
        coin(address('bc1p', 701), 50000000, 32, 1, 2028),
      ],
      inscriptions: [],
      activity: [confirmed(70000000, 3120, 41), confirmed(50000000, 20280, 42)],
      miniscript: {
        parent: 'savings',
        policy: '2-of-3 · Cosigned',
        scriptType: 'Taproot',
        checksum: 'knpz7uhm',
        script: 'tr(unspendable,multi_a(2,Alice,Bob,Carol))',
        descriptor: `tr(50929b74c1a04954b78b4b6035e97a5e078a5a0f28ec96d547bfee9ace803ac0,multi_a(2,${aliceKey}/<0;1>/*,${bobKey}/<0;1>/*,${carolKey}/<0;1>/*))#knpz7uhm`,
        portalHost: 'portal.saffron.money',
        onChainBackup: inscriptionId(88),
        spendPaths: [
          {
            who: 'Any 2 of Alice, Bob and Carol',
            when: null,
            cosigned: {
              signers: 'Your key and 1 cosigner',
              cosigners: 'With Bob or Carol',
              wait: 'Any time',
            },
          },
        ],
        cosigners: [
          { name: 'Alice', own: true, key: aliceKey },
          { name: 'Bob', own: false, key: bobKey },
          { name: 'Carol', own: false, key: carolKey },
        ],
      },
    },
  }
}
