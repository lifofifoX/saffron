import { h } from 'preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { confirmSend, prepareInscriptionSend } from '../src/background/services/send'
import { ordUnreachableMessage } from '../src/background/services/sync'
import { inscriptionGoneMessage } from '../src/shared/missing-inscription'
import { ReviewScreen } from '../src/ui/pages/popup/send/review-screen'
import { externalAddress, type FakeChain, fakeInscriptionId } from './fake-chain'
import { screen, show } from './popup-render'
import { ordinalsAddress, paymentAddress, startWallet } from './service-setup'

const sentInscription = fakeInscriptionId('sent')

let chain: FakeChain
let ordinals: string
let sent: string

beforeEach(async () => {
  chain = await startWallet()
  ordinals = await ordinalsAddress()
  sent = chain.fund(ordinals, 10_000n)
  chain.inscribe(sent, sentInscription)
})

afterEach(async () => {
  await show(null)
  vi.unstubAllGlobals()
})

function sendInscription() {
  return prepareInscriptionSend({
    inscriptionId: sentInscription,
    recipient: externalAddress,
    feeRate: 2,
    pathIndex: null,
    preimages: [],
  })
}

async function fundWrongLane(): Promise<string> {
  const wrongLane = chain.fund(await paymentAddress('receive', 0), 100_000n)

  chain.inscribe(wrongLane, fakeInscriptionId('wronglane'))

  return wrongLane
}

describe('sending an inscription', () => {
  it('pays the fee with a clean payment coin before one carrying an inscription', async () => {
    await fundWrongLane()

    const clean = chain.fund(await paymentAddress('receive', 1), 20_000n)
    const preview = await sendInscription()

    expect(preview.inputs.map((input) => input.outpoint)).toEqual([sent, clean])
    expect(preview.warnings).toEqual([])
  })

  // A site's Send window shows this review for an inscription the site chose, so it names the one
  // that moves by its number and its whole ID.
  it('names only the inscriptions on the coin it sends, each by its number and whole ID', async () => {
    const wrongLane = await fundWrongLane()
    const preview = await sendInscription()

    await show(h(ReviewScreen, { preview }))

    expect(preview.inputs.map((input) => input.outpoint)).toEqual([sent, wrongLane])
    expect(screen().querySelector('[data-testid="review-sent-inscriptions"]')?.textContent).toBe(
      `Inscription #0${sentInscription}`,
    )
    expect(screen().textContent).toContain(
      '1 inscription on a payment coin could be lost to the fee.',
    )
  })

  it('refuses to send while ord is unreachable', async () => {
    chain.fund(await paymentAddress('receive', 0), 50_000n)
    chain.setOrdDown(true)

    await expect(sendInscription()).rejects.toThrow(ordUnreachableMessage)
  })

  it.each([false, true])(
    'says an inscription it just sent is gone (Esplora saw the send: %s)',
    async (esploraSawIt) => {
      chain.fund(await paymentAddress('receive', 0), 50_000n)

      const preview = await sendInscription()
      const { txid } = await confirmSend(preview.planId)

      if (esploraSawIt) chain.applyBroadcast(txid)

      await expect(sendInscription()).rejects.toThrow(inscriptionGoneMessage)
    },
  )

  it('sends an inscription from a later protected address, signed with that address’s key', async () => {
    const laterInscription = fakeInscriptionId('later')
    const later = chain.fund(await ordinalsAddress(2), 10_000n)

    chain.inscribe(later, laterInscription)
    chain.fund(await paymentAddress('receive', 1), 20_000n)

    const preview = await prepareInscriptionSend({
      inscriptionId: laterInscription,
      recipient: externalAddress,
      feeRate: 2,
      pathIndex: null,
      preimages: [],
    })
    const { txid } = await confirmSend(preview.planId)

    expect(preview.inputs[0]?.outpoint).toBe(later)
    expect(txid).toMatch(/^[0-9a-f]{64}$/)
  })

  it('moves an inscription off a payment address to the ordinals address, unchecked', async () => {
    const wrongLane = await fundWrongLane()

    chain.fund(await paymentAddress('receive', 1), 20_000n)

    const preview = await prepareInscriptionSend({
      inscriptionId: fakeInscriptionId('wronglane'),
      recipient: ordinals,
      feeRate: 2,
      pathIndex: null,
      preimages: [],
    })

    expect(preview.inputs[0]?.outpoint).toBe(wrongLane)
    expect(preview.outputs[0]).toMatchObject({ address: ordinals, kind: 'inscription' })
    expect(preview.recipientCheck).toEqual({ kind: 'own', lane: 'ordinals' })
    expect(preview.needsRecipientCheck).toBe(false)
    expect(preview.leaving).toBe(preview.fee)
  })

  it('says so when the inscription has left the wallet', async () => {
    chain.fund(await paymentAddress('receive', 0), 50_000n)
    chain.spend(sent)

    await expect(sendInscription()).rejects.toThrow(inscriptionGoneMessage)
  })
})
