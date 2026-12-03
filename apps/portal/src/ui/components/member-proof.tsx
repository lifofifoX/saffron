import type { MemberStatement } from '@saffron/core'
import { Button, downloadFile, Notice, Select, ShieldIcon } from '@saffron/ui'
import { useState } from 'preact/hooks'
import type { ProofOffer } from '../../events/proof-offer'
import type { MemberEvent, SetupEvent, SlotKey } from '../../events/wallet-events'
import type { BuiltWallet } from '../../setup/wallet-setup'
import { proofPsbtFile, proveWithPsbt } from '../../signers/file-signer'
import type { Signer } from '../../signers/signer'
import { availableSigners, proofWaitsMessage } from '../../signers/signers'
import { errorMessage } from '../error-message'
import { FileButton } from './file-button'
import { SignerKeyword } from './keywords'

type MemberProofProps = {
  setup: SetupEvent
  slots: (SlotKey | null)[]
  labels: string[]
  offer: ProofOffer
  wallet: BuiltWallet | null // once built, a key can be proven with a PSBT file
  statementFor: (slot: number) => MemberStatement
  post: (event: MemberEvent) => Promise<void>
}

type Way = Signer['id'] | 'psbt'

// Members prove a key by signing a statement with it, so a link alone doesn't let anyone propose,
// sign or cancel. The offer's suggestion stands until the person picks another slot, so a list
// that loads after the card still sets it.
export function MemberProof({
  setup,
  slots,
  labels,
  offer,
  wallet,
  statementFor,
  post,
}: MemberProofProps) {
  const [picked, setPicked] = useState<number | null>(null)
  const chosen = picked !== null && offer.slots.includes(picked) ? picked : offer.suggested
  const [working, setWorking] = useState<Way | null>(null)
  const [error, setError] = useState<string | null>(null)
  const signers = availableSigners()
  const key = slots[chosen]?.key
  const chosenLabel = labels[chosen] ?? ''

  async function run(way: Way, action: (key: string) => Promise<void>) {
    if (!key) return

    setWorking(way)
    setError(null)

    try {
      await action(key)
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setWorking(null)
    }
  }

  function prove(signer: Signer) {
    run(signer.id, async (key) => {
      const signature = await signer.prove(setup.network, key, statementFor(chosen))

      await post({ kind: 'member', slot: chosen, signature })
    })
  }

  function downloadProof(built: BuiltWallet) {
    run('psbt', async (key) =>
      downloadFile(
        await proofPsbtFile(built, setup.name, setup.network, key, statementFor(chosen)),
        'application/octet-stream',
      ),
    )
  }

  function addProof(file: File) {
    run('psbt', async (key) => {
      const contents = new Uint8Array(await file.arrayBuffer())

      await post(proveWithPsbt(setup.network, key, statementFor(chosen), contents))
    })
  }

  return (
    <section
      class="flex flex-col gap-3 rounded-group border border-warning/35 bg-warning/8 px-4 py-3.5"
      data-testid="member-proof"
    >
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden="true"
            class="flex size-7 shrink-0 items-center justify-center rounded-control bg-warning/15 text-warning"
          >
            <ShieldIcon size={14} />
          </span>
          <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <h2 class="text-[13.5px] font-semibold">Confirm key</h2>
            {offer.slots.length === 1 && chosenLabel && <SignerKeyword name={chosenLabel} />}
            <span class="text-[12.5px] text-content-muted">to propose, sign and cancel.</span>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          {offer.slots.length > 1 && (
            <Select
              label="Your key"
              options={offer.slots.map((position) => ({
                value: position,
                label: labels[position] ?? '',
              }))}
              selected={chosen}
              onSelect={setPicked}
            />
          )}
          {signers.map((signer) => (
            <Button
              key={signer.id}
              size="small"
              variant={signer.preferred ? 'primary' : 'secondary'}
              loading={working === signer.id}
              disabled={working !== null}
              onClick={() => prove(signer)}
            >
              Confirm with {signer.name}
            </Button>
          ))}
        </div>
      </div>

      {wallet ? (
        <div class="flex flex-wrap items-center justify-between gap-2 border-t border-warning/20 pt-2.5">
          <span class="text-xs text-content-muted">Or sign a zero-spend proof PSBT:</span>
          <div class="flex flex-wrap items-center gap-2">
            <Button
              size="small"
              variant="secondary"
              loading={working === 'psbt'}
              disabled={working !== null}
              onClick={() => downloadProof(wallet)}
            >
              Download proof PSBT
            </Button>
            <FileButton label="Add signed proof" accept=".psbt,.txt" onFile={addProof} />
          </div>
        </div>
      ) : (
        signers.length === 0 && <p class="text-xs text-content-muted">{proofWaitsMessage}</p>
      )}
      {error && <Notice>{error}</Notice>}
    </section>
  )
}
