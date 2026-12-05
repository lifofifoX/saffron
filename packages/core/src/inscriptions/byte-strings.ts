import { concatBytes } from '@noble/hashes/utils.js'

// The one CBOR shape Saffron writes into an inscription's metadata, an array of byte strings,
// encoded the shortest way and read back only that way.

const arrayType = 0x80
const bytesType = 0x40
const typeMask = 0xe0
const oneByteLength = 24
const twoByteLength = 25

export function encodeByteStrings(items: readonly Uint8Array[]): Uint8Array {
  return concatBytes(
    header(arrayType, items.length),
    ...items.flatMap((item) => [header(bytesType, item.length), item]),
  )
}

export function decodeByteStrings(data: Uint8Array): Uint8Array[] | null {
  const reader = { data, position: 0 }
  const count = readHeader(reader, arrayType)

  if (count === null) return null

  const items: Uint8Array[] = []

  for (let index = 0; index < count; index++) {
    const length = readHeader(reader, bytesType)

    if (length === null || reader.position + length > data.length) return null

    items.push(data.subarray(reader.position, reader.position + length))
    reader.position += length
  }

  return reader.position === data.length ? items : null
}

function header(majorType: number, value: number): Uint8Array {
  if (value < oneByteLength) return Uint8Array.of(majorType | value)
  if (value < 0x100) return Uint8Array.of(majorType | oneByteLength, value)
  if (value < 0x10000) return Uint8Array.of(majorType | twoByteLength, value >> 8, value & 0xff)

  throw new Error('Saffron writes no CBOR item longer than 65,535')
}

function readHeader(reader: { data: Uint8Array; position: number }, majorType: number) {
  const first = reader.data[reader.position]

  if (first === undefined || (first & typeMask) !== majorType) return null

  const additional = first & ~typeMask

  reader.position += 1

  if (additional < oneByteLength) return additional

  const width = additional === oneByteLength ? 1 : additional === twoByteLength ? 2 : 0
  const bytes = reader.data.subarray(reader.position, reader.position + width)

  if (width === 0 || bytes.length < width) return null

  reader.position += width

  const value = bytes.reduce((total, byte) => total * 0x100 + byte, 0)
  const shortest = width === 1 ? value >= oneByteLength : value >= 0x100

  return shortest ? value : null
}
