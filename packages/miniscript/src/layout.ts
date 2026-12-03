import { type AddressChain, type AddressRole, chainIndex } from '@saffron/core'

// A miniscript wallet's lanes: receive index 0 is the ordinals address, payment receive index i
// is receive index i + 1, and change index i is change index i.
export const ordinalsIndex = 0

// Every key of a wallet ends in its receive and change chains, then the address index.
export const receiveAndChangeEnding = `/<${chainIndex('receive')};${chainIndex('change')}>/*`

// BIP388 templates and BIP129 records write those steps as /**; BIP129 then lists them as path
// restrictions.
export const templateKeyEnding = '/**'

// A template's key placeholders, @0/** and on, with the key's position as the first group.
export function templateKeyPlaceholders(): RegExp {
  return new RegExp(`@(\\d+)${templateKeyEnding.replace(/\*/g, '\\*')}`, 'g')
}

export function paymentIndexOnChain(chain: AddressChain, index: number): number {
  return chain === 'receive' ? index + 1 : index
}

export function roleAt(chain: AddressChain, index: number): AddressRole {
  if (chain === 'change') return 'change'

  return index === ordinalsIndex ? 'ordinals' : 'receive'
}
