import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  type CompileRequest,
  compileWallet,
  deriveScripts,
  ordinalsIndex,
  paymentIndexOnChain,
  type SpendPath,
} from '../src'
import { freshTestKey, loadEngine, pathWhere, type TestKey } from '../test/fixtures'

// Runs docs/recover.md's commands in its order, so the guide can't drift from what Bitcoin Core does.

const scripts = resolve(import.meta.dirname, '../../../infra/regtest/scripts')
const guide = readFileSync(resolve(import.meta.dirname, '../../../docs/recover.md'), 'utf8')
const run = `recover-guide-${Date.now()}`
const [first, second, third] = [freshTestKey(), freshTestKey(), freshTestKey()]
const keys = [first, second, third]
const satsPerBitcoin = 100_000_000
const ordinalsAmount = '0.0001'
const paymentAmount = '0.5'
const sentAmount = '0.2'
const feeRate = 2
const loadedWallets: string[] = []

type Outpoint = { txid: string; vout: number }
type Coin = Outpoint & { amount: number }
// A version 2 PSBT, which Bitcoin Core writes from 32.1: it names each input's coin and sequence
// itself, and the locktime where a version 0 one carried a whole unsigned transaction.
type DecodedPsbt = {
  psbt_version: number
  fallback_locktime: number
  inputs: { previous_txid: string; sequence: number }[]
}

type GuideWallet = {
  policy: (creationHeight: number) => string
  context: CompileRequest['context']
  cosigners: [TestKey, TestKey]
  sendsEverything: boolean
}

type Session = {
  commands: string[]
  cli: (...args: string[]) => string
  cliJson: <Response>(...args: string[]) => Response
  cliReadingJson: <Response>(input: string[], ...args: string[]) => Response
}

const twoOfThree = 'thresh(2,pk(@0),pk(@1),pk(@2))'

const wallets: Record<string, GuideWallet> = {
  '2-of-3 in tr': {
    policy: () => twoOfThree,
    context: 'tr',
    cosigners: [first, second],
    sendsEverything: false,
  },
  '2-of-3 in wsh, sending everything': {
    policy: () => twoOfThree,
    context: 'wsh',
    cosigners: [second, third],
    sendsEverything: true,
  },
  'tr whose 2 of 3 can spend after 5 blocks': {
    policy: () => 'thresh(3,pk(@0),pk(@1),pk(@2),older(5))',
    context: 'tr',
    cosigners: [first, third],
    sendsEverything: false,
  },
  'wsh whose 2 of 3 can spend from a block height': {
    policy: (creationHeight) => `thresh(3,pk(@0),pk(@1),pk(@2),after(${creationHeight + 4}))`,
    context: 'wsh',
    cosigners: [first, second],
    sendsEverything: false,
  },
}

function regtest(script: string, ...args: string[]): string {
  return execFileSync(resolve(scripts, script), args, { encoding: 'utf8' }).trim()
}

// bitcoin-cli's -stdin reads the arguments after the given ones a line each.
function regtestReading(input: string[], script: string, ...args: string[]): string {
  return execFileSync(resolve(scripts, script), args, {
    encoding: 'utf8',
    input: `${input.join('\n')}\n`,
  }).trim()
}

function tipHeight(): number {
  return Number(regtest('cli.sh', 'getblockcount'))
}

function confirmations(txid: string): number {
  return JSON.parse(regtest('cli.sh', 'getrawtransaction', txid, 'true')).confirmations
}

function isUnspent({ txid, vout }: Outpoint): boolean {
  return regtest('cli.sh', 'gettxout', txid, String(vout)) !== ''
}

function commandName(args: string[]): string {
  const name = args.find((arg) => !arg.startsWith('-'))

  if (!name) throw new Error(`No command in ${args.join(' ')}`)

  return name
}

function guideCommands(): string[] {
  const blocks = guide.match(/```sh\n[\s\S]*?```/g) ?? []
  const lines = blocks.flatMap((block) => block.split('\n')).map((line) => line.trim())

  return lines
    .filter((line) => line.startsWith('bitcoin-cli '))
    .map((line) => commandName(line.split(/\s+/).slice(1)))
}

function distinct(names: string[]): string[] {
  return [...new Set(names)]
}

function toSats(amount: number | string): number {
  return Math.round(Number(amount) * satsPerBitcoin)
}

function toBitcoin(sats: number): string {
  return (sats / satsPerBitcoin).toFixed(8)
}

function outpointOf({ txid, vout }: Outpoint): Outpoint {
  return { txid, vout }
}

function hardenedAsH(text: string): string {
  return text.replaceAll("'", 'h')
}

function withoutChecksum(descriptor: string): string {
  return descriptor.replace(/#.*$/, '')
}

// Step 6: the cosigner's key with the account's tprv in place of its tpub.
function withPrivateKey(descriptor: string, cosigner: TestKey): string {
  const [origin, publicKey] = cosigner.expression.split(']')
  const path = origin?.split('/').slice(1).join('/')

  if (!path || !publicKey || !descriptor.includes(hardenedAsH(cosigner.expression))) {
    throw new Error('The cosigner is not in the wallet')
  }

  const privateKey = cosigner.master.derive(`m/${path}`).privateExtendedKey

  return descriptor.replace(publicKey, privateKey)
}

function startSession(): Session {
  const commands: string[] = []

  function cli(...args: string[]): string {
    commands.push(commandName(args))

    return regtest('cli.sh', ...args)
  }

  function cliJson<Response>(...args: string[]): Response {
    return JSON.parse(cli(...args)) as Response
  }

  function cliReadingJson<Response>(input: string[], ...args: string[]): Response {
    commands.push(commandName(args))

    return JSON.parse(regtestReading(input, 'cli.sh', '-stdin', ...args)) as Response
  }

  return { commands, cli, cliJson, cliReadingJson }
}

function checksummed(session: Session, descriptor: string): string {
  const { checksum } = session.cliJson<{ checksum: string }>('getdescriptorinfo', descriptor)

  return `${descriptor}#${checksum}`
}

function createWallet(session: Session, name: string, ...options: string[]): string {
  session.cli('-named', 'createwallet', `wallet_name=${name}`, ...options, 'blank=true')
  loadedWallets.push(name)

  return `-rpcwallet=${name}`
}

function importDescriptor(session: Session, wallet: string, request: object): void {
  const results = session.cliJson<{ success: boolean }[]>(
    wallet,
    'importdescriptors',
    JSON.stringify([{ ...request, timestamp: 'now' }]),
  )

  expect(results.map((result) => result.success)).toEqual([true])
}

function lockOrdinalsCoins(session: Session, recovery: string, descriptor: string): Outpoint[] {
  const [receive] = session.cliJson<string[][]>('deriveaddresses', descriptor, '[0,0]')
  const coins = session
    .cliJson<Coin[]>(recovery, 'listunspent', '0', '9999999', JSON.stringify(receive))
    .map(outpointOf)

  expect(session.cli(recovery, 'lockunspent', 'false', JSON.stringify(coins), 'true')).toBe('true')
  expect(session.cliJson<Outpoint[]>(recovery, 'listlockunspent')).toEqual(coins)

  return coins
}

function createPsbt(
  session: Session,
  recovery: string,
  path: SpendPath,
  payee: string,
  sendsEverything: boolean,
): string {
  const funded = (inputs: object[], amount: string, options: object): string =>
    session.cliJson<{ psbt: string }>(
      recovery,
      'walletcreatefundedpsbt',
      JSON.stringify(inputs),
      JSON.stringify([{ [payee]: amount }]),
      String(path.after ?? 0),
      JSON.stringify({ fee_rate: feeRate, ...options }),
    ).psbt

  if (path.older !== null) {
    const sequence = path.older
    const coins = session.cliJson<Coin[]>(recovery, 'listunspent', String(sequence))

    return funded(
      coins.map((coin) => ({ ...outpointOf(coin), sequence })),
      sentAmount,
      {},
    )
  }

  if (!sendsEverything) return funded([], sentAmount, {})

  const coins = session.cliJson<Coin[]>(recovery, 'listunspent')
  const total = coins.reduce((sum, coin) => sum + toSats(coin.amount), 0)

  return funded([], toBitcoin(total), { subtractFeeFromOutputs: [0] })
}

function sign(
  session: Session,
  descriptor: string,
  cosigner: TestKey,
  psbt: string,
  walletName: string,
): string {
  const privateDescriptor = withPrivateKey(withoutChecksum(descriptor), cosigner)
  const { checksum } = session.cliReadingJson<{ checksum: string }>(
    [privateDescriptor],
    'getdescriptorinfo',
  )
  const signer = createWallet(session, walletName)
  const results = session.cliReadingJson<{ success: boolean }[]>(
    [JSON.stringify([{ desc: `${privateDescriptor}#${checksum}`, timestamp: 'now' }])],
    signer,
    'importdescriptors',
  )

  expect(results.map((result) => result.success)).toEqual([true])

  const signed = session.cliJson<{ psbt: string }>(signer, 'walletprocesspsbt', psbt).psbt

  session.cli('unloadwallet', walletName)
  loadedWallets.splice(loadedWallets.indexOf(walletName), 1)

  return signed
}

function broadcast(session: Session, signed: string[]): string {
  const combined = session.cli('combinepsbt', JSON.stringify(signed))
  const finalized = session.cliJson<{ complete: boolean; hex: string }>('finalizepsbt', combined)

  expect(finalized.complete).toBe(true)

  return session.cli('sendrawtransaction', finalized.hex)
}

function compile(wallet: GuideWallet, creationHeight: number) {
  const analysis = compileWallet({
    text: wallet.policy(creationHeight),
    keys: keys.map((key) => key.expression),
    context: wallet.context,
    network: 'regtest',
  })
  const path = pathWhere(analysis, (candidate) =>
    candidate.signers.every((group) => group.threshold === 2),
  )

  return {
    descriptor: analysis.descriptor,
    path,
    ordinalsAddress: receiveAddress(analysis.descriptor, ordinalsIndex),
    paymentAddress: receiveAddress(analysis.descriptor, paymentIndexOnChain('receive', 0)),
  }
}

function receiveAddress(descriptor: string, index: number): string {
  const [script] = deriveScripts({
    descriptor,
    network: 'regtest',
    chain: 'receive',
    indexes: [index],
  })

  if (!script) throw new Error('No receive script')

  return script.address
}

// The payment coin gets its first confirmation when it is funded.
function blocksUntilOpen(path: SpendPath): number {
  if (path.older !== null) return path.older - 1
  if (path.after !== null) return Math.max(0, path.after - tipHeight())

  return 0
}

beforeAll(loadEngine)

afterAll(() => {
  for (const name of loadedWallets) regtest('cli.sh', 'unloadwallet', name)
})

describe.each(Object.entries(wallets))('Recovering a %s with Bitcoin Core', (name, wallet) => {
  it('follows the guide and leaves receive index 0 unspent', { timeout: 120_000 }, () => {
    const prefix = `${run}-${name.replaceAll(/\W+/g, '-')}`
    const creationHeight = tipHeight()
    const { descriptor, path, ordinalsAddress, paymentAddress } = compile(wallet, creationHeight)
    const ordinalsTxid = regtest('fund.sh', ordinalsAddress, ordinalsAmount)
    const paymentTxid = regtest('fund.sh', paymentAddress, paymentAmount)

    const blocks = blocksUntilOpen(path)

    if (blocks > 0) regtest('mine.sh', String(blocks))

    const payee = regtest('cli.sh', '-rpcwallet=miner', 'getnewaddress')
    const session = startSession()
    const shared = checksummed(session, withoutChecksum(hardenedAsH(descriptor)))
    const recovery = createWallet(session, `${prefix}-recovery`, 'disable_private_keys=true')

    importDescriptor(session, recovery, { desc: shared, active: true })
    session.cli(recovery, 'rescanblockchain', String(creationHeight))

    const balances = session.cliJson<{ mine: { trusted: number } }>(recovery, 'getbalances')

    expect(toSats(balances.mine.trusted)).toBe(toSats(ordinalsAmount) + toSats(paymentAmount))

    const ordinalsCoins = lockOrdinalsCoins(session, recovery, shared)

    expect(ordinalsCoins.map((coin) => coin.txid)).toEqual([ordinalsTxid])

    const psbt = createPsbt(session, recovery, path, payee, wallet.sendsEverything)
    const decoded = session.cliJson<DecodedPsbt>('decodepsbt', psbt)

    expect(decoded.psbt_version).toBe(2)
    expect(decoded.inputs.map((input) => [input.previous_txid, input.sequence])).toEqual([
      [paymentTxid, path.sequence],
    ])
    expect(decoded.fallback_locktime).toBe(path.lockTime)

    const signed = wallet.cosigners.map((cosigner, index) =>
      sign(session, shared, cosigner, psbt, `${prefix}-cosigner-${index + 1}`),
    )
    const txid = broadcast(session, signed)

    regtest('mine.sh')

    expect(confirmations(txid)).toBeGreaterThan(0)
    expect(ordinalsCoins.every(isUnspent)).toBe(true)
    expect(distinct(session.commands)).toEqual(distinct(guideCommands()))
  })
})
