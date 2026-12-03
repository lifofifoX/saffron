import SpeculosHttpTransport from '@ledgerhq/hw-transport-node-speculos-http'
import {
  addressAccount,
  keyExpressionAt,
  masterFingerprint,
  memberStatement,
  miniscriptAccountPath,
  mnemonicToSeed,
  networks,
  newSignInChallenge,
  signInText,
  transactionIdOf,
  verifyMemberProof,
  verifySignIn,
} from '@saffron/core'
import { type LedgerSession, sessionOver } from '@saffron/ledger'
import { finalizePsbt, ordinalsIndex } from '@saffron/miniscript'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { SpeculosDevice } from '../../../packages/ledger/test/speculos-device'
import { notThisKeyMessage } from '../src/ledger/ledger-errors'
import { signInTextOnLedger } from '../src/ledger/ledger-sign-in'
import {
  ledgerKey,
  registeredWallet,
  showAddressZero,
  signOnLedger,
  signWithLedgerKey,
} from '../src/ledger/ledger-wallet'
import { extendedKeyOf, normalizedKey } from '../src/setup/key-expression'
import { signaturesFromPsbt } from '../src/signers/file-signer'
import { draftProposal } from '../src/spend/new-proposal'
import { requestWithFunding } from '../src/spend/proposal-actions'
import type { ProposalView } from '../src/spend/proposal-views'
import { loadEngine } from './engine'
import { MemoryStorage } from './memory-storage'
import {
  accountKey,
  FakeChain,
  network,
  recipientAddress,
  signed,
  testWallet,
} from './wallet-fixtures'

vi.mock('../src/engine/engine-client', () => import('./engine-client-in-process'))

const speculosUrl = process.env.LEDGER_SPECULOS_URL
const mnemonic = process.env.LEDGER_TEST_MNEMONIC

if (!speculosUrl || !mnemonic) throw new Error('Run the Ledger tests with pnpm test:ledger')

const device = new SpeculosDevice(speculosUrl)
let transport: SpeculosHttpTransport
let session: LedgerSession

beforeAll(async () => {
  loadEngine()
  vi.stubGlobal('localStorage', new MemoryStorage())

  const { protocol, hostname, port } = new URL(speculosUrl)

  transport = await SpeculosHttpTransport.open({
    baseURL: `${protocol}//${hostname}`,
    apiPort: port,
  })
  session = await sessionOver(transport, network)
})

afterAll(async () => {
  await transport?.close()
})

it('exports the BIP87 account key its seed derives', async () => {
  const seed = await mnemonicToSeed(mnemonic, '')
  const expected = keyExpressionAt(
    seed,
    miniscriptAccountPath(networks.regtest, 3),
    networks.regtest,
  )

  expect(normalizedKey(await ledgerKey(session, 3))).toBe(normalizedKey(expected))
})

it('signs the sign-in text with its first payment address, which proves the address account', async () => {
  const text = signInText(newSignInChallenge('http://127.0.0.1:5174', Date.now()))
  const { address, signature, fingerprint } = await device.approving(() =>
    signInTextOnLedger(session, text),
  )

  // Bitcoin Test writes testnet addresses, regtest included.
  expect(address).toMatch(/^tb1q/)
  expect(fingerprint).toBe(masterFingerprint(await mnemonicToSeed(mnemonic, '')))
  expect(verifySignIn(addressAccount(address), text, signature)).toBe(true)
})

it('proves its BIP87 key in a wallet, and refuses a key another device holds', async () => {
  const key = await ledgerKey(session, 0)
  const statement = {
    portal: 'http://127.0.0.1:5174',
    walletId: 'R'.repeat(22),
    author: 'M'.repeat(22),
    slot: 1,
  }
  const signature = await device.approving(() =>
    signWithLedgerKey(session, key, memberStatement(statement)),
  )

  expect(verifyMemberProof(statement, signature, extendedKeyOf(key), networks.regtest)).toBe(true)
  expect(
    verifyMemberProof({ ...statement, slot: 2 }, signature, extendedKeyOf(key), networks.regtest),
  ).toBe(false)
  await expect(
    signWithLedgerKey(session, accountKey(1), memberStatement(statement)),
  ).rejects.toThrow(notThisKeyMessage)
})

describe.each(['wsh', 'tr'] as const)('a 2-of-3 %s wallet with a Ledger key', (context) => {
  it('registers, shows address 0 and signs what a software cosigner completes', async () => {
    const wallet = testWallet(
      'thresh(2,pk(@0),pk(@1),pk(@2))',
      [await ledgerKey(session, 0), accountKey(1), accountKey(2)],
      context,
    )
    const walletName = `Speculos ${context}`
    const registered = await device.approving(() =>
      registeredWallet(session, walletName, wallet.analysis),
    )

    await device.approving(() =>
      showAddressZero(session, registered, wallet.lanes.receive[ordinalsIndex]?.address as string),
    )
    // This browser kept the registration, so the device isn't asked again.
    expect((await registeredWallet(session, walletName, wallet.analysis)).hmac).toEqual(
      registered.hmac,
    )

    const chain = new FakeChain(wallet)
    const read = chain.read([chain.coin('receive', 1, 100_000n)])
    const proposal = draftProposal(
      {
        send: { kind: 'bitcoin', amount: 20_000n },
        recipient: recipientAddress(),
        feeRate: 2,
        pathIndex: 0,
        replacing: null,
      },
      { analysis: wallet.analysis, network, read, views: [] },
    )
    const txid = transactionIdOf(proposal.transaction)
    const [open] = (await chain.views([proposal], read)) as [ProposalView]
    const opened = open.open

    if (!opened) throw new Error('The proposal is not open')

    const fromLedger = await signaturesFromPsbt(
      open,
      await device.approving(async () =>
        signOnLedger(session, registered, (await requestWithFunding(opened)).psbt),
      ),
    )
    const [collecting] = (await chain.views([proposal, fromLedger], read)) as [ProposalView]
    const [ready] = await chain.views(
      [proposal, fromLedger, { kind: 'signatures', txid, signatures: await signed(collecting, 1) }],
      read,
    )
    const finished = ready?.open

    expect(fromLedger.signatures.length).toBeGreaterThan(0)
    expect(collecting.status.kind).toBe('collecting')
    expect(ready?.status.kind).toBe('ready')
    expect(
      finished &&
        finalizePsbt({ ...finished.request, psbt: finished.collected.psbt, preimages: [] }).txid,
    ).toBe(txid)
  })
})
