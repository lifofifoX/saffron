import { concatBytes } from '@noble/hashes/utils.js'
import { hardenedOffset } from '@saffron/core'
import { refusePrivateKeys } from './private-keys'

// BIP138's byte encodings: compact sizes, derivation paths and the payload's content items.

export type BackupContent =
  | { kind: 'descriptor'; text: string } // BIP380
  | { kind: 'policy'; text: string } // BIP388, a JSON wallet policy document
  | { kind: 'bip'; number: number; data: Uint8Array } // what another BIP defines, such as BIP329 labels
  | { kind: 'vendor'; tag: Uint8Array; data: Uint8Array }
  | { kind: 'string'; text: string }

export type ContentType =
  | { kind: 'bip'; number: number }
  | { kind: 'vendor'; tag: Uint8Array }
  | { kind: 'string' }

export const damagedMessage = 'This BIP138 backup is damaged'
export const noContentMessage = 'A BIP138 backup needs at least one content item'

export const maximumCount = 255 // a one-byte count: paths, a path's steps, secrets
const descriptorBip = 380
const policyBip = 388
const endType = 0x00
const bipType = 0x01
const vendorType = 0x02
const stringType = 0x03
const firstRefusedType = 0x80
const newerContentMessage = 'This BIP138 backup holds content that needs a newer version to read'
const tooManyPathsMessage = `A BIP138 backup holds at most ${maximumCount} derivation paths`

// The account paths recovery tries on every signer, accounts 0 to 9 of each, so a backup doesn't
// need to carry them. BIP87's come first, as Saffron's own keys use it.
const commonAccountCount = 10
const commonPathForms = [
  "87'/C'/A'",
  "48'/C'/A'/2'",
  "48'/C'/A'/1'",
  "86'/C'/A'",
  "84'/C'/A'",
  "49'/C'/A'",
  "44'/C'/A'",
]

const compactSizeForms = [
  { prefix: 0xfd, width: 2, minimum: 0xfd },
  { prefix: 0xfe, width: 4, minimum: 0x10000 },
  { prefix: 0xff, width: 8, minimum: 0x100000000 },
]

const utf8Decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const utf8Encoder = new TextEncoder()

export class ByteReader {
  readonly bytes: Uint8Array
  offset = 0

  constructor(bytes: Uint8Array) {
    this.bytes = bytes
  }

  get remaining(): number {
    return this.bytes.length - this.offset
  }

  peek(): number | undefined {
    return this.bytes[this.offset]
  }

  take(length: number): Uint8Array {
    if (length > this.remaining) throw new Error(damagedMessage)

    const taken = this.bytes.slice(this.offset, this.offset + length)
    this.offset += length

    return taken
  }

  byte(): number {
    return this.take(1)[0] as number
  }

  // Bitcoin's compact size, refused unless written in its shortest form.
  compactSize(): number {
    const prefix = this.byte()
    const form = compactSizeForms.find((candidate) => candidate.prefix === prefix)

    if (!form) return prefix

    const value = this.take(form.width).reduceRight((total, byte) => total * 256 + byte, 0)

    if (value < form.minimum) throw new Error(damagedMessage)

    return value
  }
}

export function compactSize(value: number): Uint8Array {
  if (value < 0xfd) return Uint8Array.of(value)
  if (value > 0xffffffff) throw new Error('This is too long for a BIP138 backup')

  const short = value <= 0xffff
  const bytes = new Uint8Array(short ? 3 : 5)
  const view = new DataView(bytes.buffer)

  bytes[0] = short ? 0xfd : 0xfe

  if (short) view.setUint16(1, value, true)
  else view.setUint32(1, value, true)

  return bytes
}

// The common paths for a network's BIP44 coin type: 0 for mainnet, 1 for test networks.
export function commonPaths(coinType: number): string[] {
  return commonPathForms.flatMap((form) =>
    Array.from(
      { length: commonAccountCount },
      (_, account) => `m/${form.replace('C', String(coinType)).replace('A', String(account))}`,
    ),
  )
}

// A backup leaves out the common paths of either coin type.
export function isCommonPath(path: string): boolean {
  const text = pathText(childrenOf(path))

  return [0, 1].some((coinType) => commonPaths(coinType).includes(text))
}

// Sorted and without duplicates, as the BIP asks.
export function encodeDerivationPaths(paths: string[]): Uint8Array {
  const unique = new Map(paths.map(childrenOf).map((children) => [pathText(children), children]))
  const sorted = [...unique.values()].sort(comparePaths)

  if (sorted.length > maximumCount) throw new Error(tooManyPathsMessage)

  return concatBytes(Uint8Array.of(sorted.length), ...sorted.map(encodePath))
}

export function readDerivationPaths(reader: ByteReader): string[] {
  const count = reader.byte()
  const paths = Array.from({ length: count }, () => pathText(readPath(reader)))

  return [...new Set(paths)]
}

export function encodeContentType(type: ContentType): Uint8Array {
  switch (type.kind) {
    case 'bip':
      return bipContentType(type.number)
    case 'vendor':
      return concatBytes(Uint8Array.of(vendorType), compactSize(type.tag.length), type.tag)
    case 'string':
      return Uint8Array.of(stringType, 0)
  }
}

// Null for a type below 0x80 that this version doesn't know, which the payload skips.
export function readContentType(reader: ByteReader): ContentType | null {
  const type = reader.byte()

  if (type === bipType) return { kind: 'bip', number: bigEndianNumber(reader.take(2)) }
  if (type === endType) throw new Error(damagedMessage)
  if (type >= firstRefusedType) throw new Error(newerContentMessage)

  const parameters = reader.take(reader.compactSize())

  if (type === vendorType) return { kind: 'vendor', tag: parameters }
  if (type !== stringType) return null
  if (parameters.length > 0) throw new Error(damagedMessage)

  return { kind: 'string' }
}

export function encodePayload(contents: BackupContent[]): Uint8Array {
  if (contents.length === 0) throw new Error(noContentMessage)

  return concatBytes(
    ...contents.flatMap((content) => {
      const data = contentData(content)

      return [encodeContentType(contentTypeOf(content)), compactSize(data.length), data]
    }),
  )
}

// Items run to a 0x00 type or the payload's end; what follows a 0x00 is padding.
export function decodePayload(payload: Uint8Array): BackupContent[] {
  const reader = new ByteReader(payload)
  const contents: BackupContent[] = []
  let items = 0

  while (reader.remaining > 0 && reader.peek() !== endType) {
    const type = readContentType(reader)
    const data = reader.take(reader.compactSize())

    items += 1

    if (type) contents.push(contentOf(type, data))
  }

  if (items === 0) throw new Error(noContentMessage)

  return contents
}

// BIP32 child indexes, hardened where a step ends in ' or h.
function childrenOf(path: string): number[] {
  const [root, ...steps] = path.split('/')
  const message = `${path} isn't a derivation path a BIP138 backup can hold`

  if (root !== 'm' || steps.length === 0 || steps.length > maximumCount) throw new Error(message)

  return steps.map((step) => {
    const match = /^(\d+)(['h]?)$/.exec(step)
    const index = Number(match?.[1])

    if (!match || index >= hardenedOffset) throw new Error(message)

    return match[2] ? index + hardenedOffset : index
  })
}

function pathText(children: number[]): string {
  const steps = children.map((child) =>
    child >= hardenedOffset ? `${child - hardenedOffset}'` : `${child}`,
  )

  return ['m', ...steps].join('/')
}

function comparePaths(left: number[], right: number[]): number {
  const differing = left.findIndex((child, index) => child !== right[index])

  if (differing === -1) return left.length - right.length
  if (differing >= right.length) return 1

  return (left[differing] as number) - (right[differing] as number)
}

function encodePath(children: number[]): Uint8Array {
  const bytes = new Uint8Array(1 + 4 * children.length)
  const view = new DataView(bytes.buffer)

  bytes[0] = children.length
  children.forEach((child, index) => {
    view.setUint32(1 + 4 * index, child)
  })

  return bytes
}

function readPath(reader: ByteReader): number[] {
  const length = reader.byte()

  if (length === 0) throw new Error(damagedMessage)

  const children = reader.take(4 * length)
  const view = new DataView(children.buffer, children.byteOffset, children.byteLength)

  return Array.from({ length }, (_, index) => view.getUint32(4 * index))
}

function bigEndianNumber(bytes: Uint8Array): number {
  return bytes.reduce((total, byte) => total * 256 + byte, 0)
}

function bipContentType(number: number): Uint8Array {
  if (!Number.isInteger(number) || number < 0 || number > 0xffff) {
    throw new Error(`A BIP138 backup can't name BIP ${number}`)
  }

  return Uint8Array.of(bipType, number >> 8, number & 0xff)
}

function contentTypeOf(content: BackupContent): ContentType {
  switch (content.kind) {
    case 'descriptor':
      return { kind: 'bip', number: descriptorBip }
    case 'policy':
      return { kind: 'bip', number: policyBip }
    case 'bip':
      return { kind: 'bip', number: content.number }
    case 'vendor':
      return { kind: 'vendor', tag: content.tag }
    case 'string':
      return { kind: 'string' }
  }
}

function contentData(content: BackupContent): Uint8Array {
  if (content.kind === 'bip' || content.kind === 'vendor') return content.data

  refusePrivateKeys(content.text)

  return utf8Encoder.encode(content.text)
}

function contentOf(type: ContentType, data: Uint8Array): BackupContent {
  if (type.kind === 'vendor') return { kind: 'vendor', tag: type.tag, data }
  if (type.kind === 'string') return { kind: 'string', text: utf8Text(data) }
  if (type.number === descriptorBip) return { kind: 'descriptor', text: utf8Text(data) }
  if (type.number === policyBip) return { kind: 'policy', text: utf8Text(data) }

  return { kind: 'bip', number: type.number, data }
}

function utf8Text(data: Uint8Array): string {
  try {
    return utf8Decoder.decode(data)
  } catch {
    throw new Error(damagedMessage)
  }
}
