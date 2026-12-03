import { expect, it, vi } from 'vitest'

vi.mock('@scure/btc-signer', async (importOriginal) => {
  const signer = await importOriginal<typeof import('@scure/btc-signer')>()

  return { ...signer, p2tr: vi.fn(signer.p2tr) }
})

// Every Saffron page loads core as it opens, the inscription sandbox page once for each tile, and
// the service worker each time Chrome starts it. A taproot output tweaks its key, and the first
// multiplication of a curve point builds a table of them, which takes milliseconds.
it('builds no taproot output as it loads', async () => {
  const { p2tr } = await import('@scure/btc-signer')

  await import('../src/index')

  expect(p2tr).not.toHaveBeenCalled()
})
