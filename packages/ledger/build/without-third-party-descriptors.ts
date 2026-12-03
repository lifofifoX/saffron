// @ledgerhq/ledger-bitcoin checks the device's addresses again with @bitcoinerlab/descriptors, a
// second descriptor, miniscript and curve library. Saffron compares every address a device shows
// with its own, so in the browser that check is off: every descriptor reads as unsupported, and
// the client warns in the console that it skipped its check.
class UnsupportedDescriptor {
  constructor() {
    throw new Error('Saffron checks Ledger addresses itself')
  }
}

export function DescriptorsFactory() {
  return { Output: UnsupportedDescriptor }
}
