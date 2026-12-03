import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { defaultEndpoints } from '@saffron/chain'
import { addressForScriptType, networks, parsePrivateKey } from '@saffron/core'

const scripts = resolve(import.meta.dirname, '../../../infra/regtest/scripts')

export const { esploraUrl, ordUrl } = defaultEndpoints.regtest

function run(script: string, ...args: string[]): string {
  return execFileSync(join(scripts, script), args, { encoding: 'utf8' }).trim()
}

export function fund(address: string, bitcoin: string): string {
  return run('fund.sh', address, bitcoin).split('\n').at(-1) ?? ''
}

// Bitcoin the miner wallet sends to the address, left unmined.
export function fundUnmined(address: string, bitcoin: string): string {
  return run('cli.sh', '-rpcwallet=miner', 'sendtoaddress', address, bitcoin)
}

export function mine(blocks = 1): void {
  run('mine.sh', String(blocks))
}

// ord takes the content type from the file name's extension.
export function inscribeFile(name: string, content: string | Uint8Array, address: string): string {
  const directory = mkdtempSync(join(tmpdir(), 'saffron-inscription-'))
  const file = join(directory, name)

  writeFileSync(file, content)

  return run('inscribe.sh', file, address).split('\n').at(-1) ?? ''
}

export function inscribeText(text: string, address: string): string {
  return inscribeFile('hello.txt', text, address)
}

// A child of a parent inscription that ord's wallet holds: a new parent, unless one is named.
export function inscribeChild(
  text: string,
  address: string,
  parent?: string,
): { parentId: string; childId: string } {
  const directory = mkdtempSync(join(tmpdir(), 'saffron-inscription-'))
  const file = join(directory, 'child.txt')

  writeFileSync(file, text)

  const output = run('inscribe-child.sh', file, address, ...(parent ? [parent] : []))
  const [parentId, childId] = (output.split('\n').at(-1) ?? '').split(' ')

  if (!parentId || !childId) {
    throw new Error(`inscribe-child.sh printed no "parent child": ${output}`)
  }

  return { parentId, childId }
}

export function minerAddress(addressType: 'bech32' | 'bech32m'): string {
  return run('cli.sh', '-rpcwallet=miner', 'getnewaddress', '', addressType)
}

export async function inscriptionAddress(inscriptionId: string): Promise<string> {
  const response = await fetch(`${ordUrl}/inscription/${inscriptionId}`, {
    headers: { Accept: 'application/json' },
  })
  const inscription = (await response.json()) as { address: string | null }

  return inscription.address ?? ''
}

export async function transactionExists(txid: string): Promise<boolean> {
  return (await fetch(`${esploraUrl}/tx/${txid}`)).ok
}

export function randomTaprootAddress(): string {
  const { publicKey } = parsePrivateKey(randomBytes(32).toString('hex'))

  return addressForScriptType(publicKey, 'p2tr', networks.regtest)
}

// Bitcoin Core's own addresses for a descriptor, so tests check Saffron against it.
export function coreAddresses(descriptor: string, first: number, last: number): string[] {
  const withoutChecksum = descriptor.split('#')[0] ?? descriptor
  const { checksum } = JSON.parse(run('cli.sh', 'getdescriptorinfo', withoutChecksum)) as {
    checksum: string
  }

  return JSON.parse(
    run(
      'cli.sh',
      'deriveaddresses',
      `${withoutChecksum}#${checksum}`,
      JSON.stringify([first, last]),
    ),
  ) as string[]
}

// The addresses a transaction's inputs spent from, as Esplora reports them.
export async function inputAddresses(txid: string): Promise<string[]> {
  const transaction = (await (await fetch(`${esploraUrl}/tx/${txid}`)).json()) as {
    vin: { prevout: { scriptpubkey_address: string } }[]
  }

  return transaction.vin.map((input) => input.prevout.scriptpubkey_address)
}

// The outpoints a transaction's inputs spent, as Esplora reports them.
export async function spentOutpoints(txid: string): Promise<string[]> {
  const transaction = (await (await fetch(`${esploraUrl}/tx/${txid}`)).json()) as {
    vin: { txid: string; vout: number }[]
  }

  return transaction.vin.map((input) => `${input.txid}:${input.vout}`)
}

// What each output of a transaction pays, in SATS, as Esplora reports them.
export async function outputValues(txid: string): Promise<number[]> {
  const transaction = (await (await fetch(`${esploraUrl}/tx/${txid}`)).json()) as {
    vout: { value: number }[]
  }

  return transaction.vout.map((output) => output.value)
}

// An inscription ord's wallet sends to the address at 1 sat/vB, left unmined.
export function transferInscription(address: string): { inscriptionId: string; txid: string } {
  const output = run('transfer-inscription.sh', address)
  const [inscriptionId, txid] = (output.split('\n').at(-1) ?? '').split(' ')

  if (!inscriptionId || !txid)
    throw new Error(`transfer-inscription.sh printed no "id txid": ${output}`)

  return { inscriptionId, txid }
}

// How many outputs, in blocks or the mempool, have paid the address.
export async function fundedOutputCount(address: string): Promise<number> {
  const stats = (await (await fetch(`${esploraUrl}/address/${address}`)).json()) as {
    chain_stats: { funded_txo_count: number }
    mempool_stats: { funded_txo_count: number }
  }

  return stats.chain_stats.funded_txo_count + stats.mempool_stats.funded_txo_count
}
