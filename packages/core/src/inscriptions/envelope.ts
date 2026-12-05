import { Script } from '@scure/btc-signer'
import { equalBytes } from '@scure/btc-signer/utils.js'

// An ord envelope in a Taproot leaf that the reveal key signs for: the inscription's fields as
// tagged pushes, then its body, each pushed in pieces no longer than a script element may be.

export type Inscription = {
  contentType: string
  metaprotocol: string
  metadata: Uint8Array // CBOR
  body: Uint8Array
}

type ScriptItem = string | number | Uint8Array

const maximumPushLength = 520
const protocolId = /* @__PURE__ */ Uint8Array.of(0x6f, 0x72, 0x64)
const contentTypeTag = /* @__PURE__ */ Uint8Array.of(1)
const metadataTag = /* @__PURE__ */ Uint8Array.of(5)
const metaprotocolTag = /* @__PURE__ */ Uint8Array.of(7)
const bodySeparator = 0

let utf8Encoder: TextEncoder | null = null
let utf8Decoder: TextDecoder | null = null

export function envelopeScript(revealKey: Uint8Array, inscription: Inscription): Uint8Array {
  utf8Encoder ??= new TextEncoder()
  const encoder = utf8Encoder

  return Script.encode([
    revealKey,
    'CHECKSIG',
    0,
    'IF',
    protocolId,
    contentTypeTag,
    encoder.encode(inscription.contentType),
    metaprotocolTag,
    encoder.encode(inscription.metaprotocol),
    ...pieces(inscription.metadata).flatMap((piece) => [metadataTag, piece]),
    bodySeparator,
    ...pieces(inscription.body),
    'ENDIF',
  ])
}

// The envelope as envelopeScript writes it, or null for any other script.
export function envelopeOf(
  leafScript: Uint8Array,
): { revealKey: Uint8Array; inscription: Inscription } | null {
  const items = decodedScript(leafScript)

  if (!items) return null

  const [revealKey, checksig, opFalse, opIf, protocol, ...rest] = items

  if (!(revealKey instanceof Uint8Array) || revealKey.length !== 32) return null
  if (checksig !== 'CHECKSIG' || opFalse !== 0 || opIf !== 'IF') return null
  if (!isBytes(protocol) || !equalBytes(protocol, protocolId)) return null
  if (rest.at(-1) !== 'ENDIF') return null

  const fields = rest.slice(0, -1)
  const separator = fields.indexOf(bodySeparator)

  if (separator === -1 || separator % 2 !== 0) return null

  const body = fields.slice(separator + 1)
  const inscription = fieldsOf(fields.slice(0, separator))

  if (!inscription || !body.every(isBytes)) return null

  return { revealKey, inscription: { ...inscription, body: joined(body) } }
}

function fieldsOf(items: ScriptItem[]): Omit<Inscription, 'body'> | null {
  const metadata: Uint8Array[] = []
  let contentType: string | null = null
  let metaprotocol: string | null = null

  for (let index = 0; index < items.length; index += 2) {
    const tag = items[index]
    const value = items[index + 1]

    if (!isBytes(tag) || !isBytes(value)) return null

    if (equalBytes(tag, metadataTag)) {
      metadata.push(value)
    } else if (equalBytes(tag, contentTypeTag) && contentType === null) {
      contentType = utf8Text(value) ?? ''
    } else if (equalBytes(tag, metaprotocolTag) && metaprotocol === null) {
      metaprotocol = utf8Text(value) ?? ''
    } else {
      return null
    }
  }

  // A field that isn't UTF-8 reads as empty, which no envelope Saffron writes has.
  if (!contentType || !metaprotocol) return null

  return { contentType, metaprotocol, metadata: joined(metadata) }
}

function pieces(bytes: Uint8Array): Uint8Array[] {
  const count = Math.ceil(bytes.length / maximumPushLength)

  return Array.from({ length: count }, (_, index) =>
    bytes.subarray(index * maximumPushLength, (index + 1) * maximumPushLength),
  )
}

function joined(parts: Uint8Array[]): Uint8Array {
  const bytes = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let offset = 0

  for (const part of parts) {
    bytes.set(part, offset)
    offset += part.length
  }

  return bytes
}

function decodedScript(script: Uint8Array): ScriptItem[] | null {
  try {
    return Script.decode(script)
  } catch {
    return null
  }
}

export function utf8Text(bytes: Uint8Array): string | null {
  try {
    utf8Decoder ??= new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
    return utf8Decoder.decode(bytes)
  } catch {
    return null
  }
}

function isBytes(item: ScriptItem | undefined): item is Uint8Array {
  return item instanceof Uint8Array
}
