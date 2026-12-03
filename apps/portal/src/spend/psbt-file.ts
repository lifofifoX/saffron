import { base64 } from '@scure/base'

const psbtMagic = [0x70, 0x73, 0x62, 0x74, 0xff]

// PSBT files come as raw bytes or as base64 text.
export function psbtText(contents: Uint8Array): string {
  if (psbtMagic.every((byte, position) => contents[position] === byte)) {
    return base64.encode(contents)
  }

  return new TextDecoder().decode(contents).trim()
}
