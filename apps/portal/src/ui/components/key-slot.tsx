import { type MiniscriptNetwork, maximumKeyNameLength } from '@saffron/miniscript'
import { Button, CopyValue, downloadFile, Notice, TextArea, TextInput } from '@saffron/ui'
import { useRef, useState } from 'preact/hooks'
import type { EventLog } from '../../events/use-event-log'
import type { KeySource, SlotKey } from '../../events/wallet-events'
import { checkSlotKey, type FilledSlot } from '../../setup/key-check'
import type { BuiltWallet } from '../../setup/wallet-setup'
import { keyFromText, proofPsbtFile, proveWithPsbt } from '../../signers/file-signer'
import type { Signer } from '../../signers/signer'
import { availableSigners, proofWaitsMessage } from '../../signers/signers'
import { errorMessage } from '../error-message'
import { FileButton } from './file-button'
import { SignerKeyword } from './keywords'
import { NumberField } from './number-field'

type KeySlotProps = {
  label: string
  name: string // the slot's own name, '' for none
  member: boolean
  provenByMe: boolean
  slot: number
  walletName: string
  wallet: BuiltWallet | null
  filled: SlotKey | null
  filledSlots: FilledSlot[]
  addedHere: string | null
  network: MiniscriptNetwork
  statementFor: EventLog['statementFor']
  post: EventLog['post']
}

const pastePlaceholder = "[fingerprint/87'/0'/0']xpub…, or a signed BSMS key record"

// The end of a key always shows: 16 base58 characters are more than anyone can grind another key
// to match. Hovering shows the whole key, and a click copies it to compare.
export const keyTail = 16

export function KeySlot({
  label,
  name,
  member,
  provenByMe,
  slot,
  walletName,
  wallet,
  filled,
  filledSlots,
  addedHere,
  network,
  statementFor,
  post,
}: KeySlotProps) {
  const [pasting, setPasting] = useState(false)
  const [asking, setAsking] = useState<Signer | null>(null) // the wallet whose account is asked
  const [claiming, setClaiming] = useState(false)
  const [showOther, setShowOther] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [newName, setNewName] = useState('')
  const [account, setAccount] = useState(0)
  const [text, setText] = useState('')
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const signers = availableSigners()
  const preferredSigners = signers.filter((signer) => signer.preferred)
  const otherSigners = signers.filter((signer) => !signer.preferred)
  const hasPreferred = preferredSigners.length > 0
  const currentSlots = useRef(filledSlots)

  // A wallet's window can stay open while other members add keys.
  currentSlots.current = filledSlots

  async function run(action: () => Promise<void>) {
    setWorking(true)
    setError(null)

    try {
      await action()
      setPasting(false)
      setAsking(null)
      setClaiming(false)
      setShowOther(false)
      setRenaming(false)
      setText('')
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setWorking(false)
    }
  }

  async function add(key: string, source: KeySource, signature?: string) {
    await checkSlotKey(key, source, currentSlots.current, network)
    await post({ kind: 'key', slot, key, source })

    if (signature) {
      await post({ kind: 'member', slot, signature })
    }
  }

  function addFrom(signer: Signer) {
    run(async () => {
      const shared = await signer.key(network, account, statementFor(slot))

      await add(shared.key, signer.keySource, shared.signature)
    })
  }

  function addFromAccount(event: Event) {
    event.preventDefault()

    if (asking) addFrom(asking)
  }

  function addPasted(event: Event) {
    event.preventDefault()

    if (working) return

    run(async () => {
      const { key, source } = keyFromText(text, network)

      await add(key, source)
    })
  }

  function proveWith(signer: Signer) {
    if (!filled) return

    run(async () => {
      const signature = await signer.prove(network, filled.key, statementFor(slot))

      await post({ kind: 'member', slot, signature })
    })
  }

  function downloadProof(built: BuiltWallet) {
    if (!filled) return

    run(async () =>
      downloadFile(
        await proofPsbtFile(built, walletName, network, filled.key, statementFor(slot)),
        'application/octet-stream',
      ),
    )
  }

  function addProofPsbt(file: File) {
    if (!filled) return

    run(async () => {
      const contents = new Uint8Array(await file.arrayBuffer())

      await post(proveWithPsbt(network, filled.key, statementFor(slot), contents))
    })
  }

  // A wallet that asks for an account opens its form; any other gives its key at once.
  function signerButton(signer: Signer) {
    return (
      <Button
        key={signer.id}
        size="small"
        variant={signer.preferred ? 'primary' : 'secondary'}
        loading={working && !signer.asksAccount}
        disabled={working && signer.asksAccount}
        onClick={() => (signer.asksAccount ? setAsking(signer) : addFrom(signer))}
      >
        Use {signer.nameWithArticle}
      </Button>
    )
  }

  function startRenaming() {
    setNewName(name)
    setError(null)
    setRenaming(true)
  }

  function rename(event: Event) {
    event.preventDefault()

    if (working) return

    run(() => post({ kind: 'name', slot, name: newName.trim() }))
  }

  async function openRecord(file: File) {
    try {
      setText(await file.text())
    } catch (caught) {
      setError(errorMessage(caught))
    }
  }

  const conflict = addedHere !== null && filled !== null && addedHere !== filled.key

  return (
    <li class="flex flex-col" data-testid={`slot-${slot}`}>
      {filled ? (
        // On a narrow page the actions take a line of their own: squeezed in beside the key, they
        // would cover the characters members compare, and a click there would claim, not copy.
        <div class="flex flex-wrap items-center gap-x-1">
          <div class="min-w-0 grow basis-[22rem] sm:basis-[25rem]">
            <CopyValue
              value={filled.key}
              label={`Copy ${label}'s key`}
              tail={keyTail}
              testId="slot-key"
            >
              <span class="flex w-28 shrink-0 items-center sm:w-40">
                <SignerKeyword name={label} own={provenByMe} />
              </span>
            </CopyValue>
          </div>
          <div class="ml-auto flex shrink-0 items-center gap-1 pr-3">
            {!provenByMe && !claiming && (
              <Button
                size="small"
                variant="ghost"
                onClick={() => {
                  setError(null)
                  setClaiming(true)
                }}
              >
                Claim key
              </Button>
            )}
            {member && !renaming && (
              <Button size="small" variant="ghost" onClick={startRenaming}>
                Rename
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div class="flex flex-wrap items-center gap-3 px-4 py-3">
          <span class="flex w-28 shrink-0 items-center sm:w-40">
            <SignerKeyword name={label} empty />
          </span>
          {!pasting && !asking && (
            <div class="ml-auto flex shrink-0 flex-wrap items-center gap-2">
              {preferredSigners.map(signerButton)}
              {hasPreferred && !showOther ? (
                <Button
                  size="small"
                  variant="ghost"
                  disabled={working}
                  data-testid="other-signer"
                  onClick={() => setShowOther(true)}
                >
                  Other signer
                </Button>
              ) : (
                <>
                  <Button
                    size="small"
                    variant="secondary"
                    disabled={working}
                    onClick={() => setPasting(true)}
                  >
                    Paste a key
                  </Button>
                  {otherSigners.map(signerButton)}
                </>
              )}
            </div>
          )}
        </div>
      )}
      {(pasting || asking || claiming || renaming || conflict || error) && (
        <div class="flex flex-col gap-3 px-4 pb-3.5">
          {claiming && filled && (
            <div class="flex flex-col gap-2.5 rounded-control border border-line bg-sub-band p-3">
              <p class="flex flex-wrap items-center gap-1.5 text-xs text-content-muted">
                <span>Confirm you hold </span>
                <SignerKeyword name={label} />
                <span> to propose and sign for it.</span>
              </p>
              {!wallet && signers.length === 0 && (
                <p class="text-xs text-content-muted">{proofWaitsMessage}</p>
              )}
              <div class="flex flex-wrap items-center gap-2">
                {signers.map((signer) => (
                  <Button
                    key={signer.id}
                    size="small"
                    variant={signer.preferred ? 'primary' : 'secondary'}
                    loading={working}
                    onClick={() => proveWith(signer)}
                  >
                    Confirm with {signer.name}
                  </Button>
                ))}
                {wallet && (
                  <>
                    <Button
                      size="small"
                      variant="secondary"
                      disabled={working}
                      onClick={() => downloadProof(wallet)}
                    >
                      Download proof PSBT
                    </Button>
                    <FileButton
                      label="Add signed proof"
                      accept=".psbt,.txt"
                      onFile={addProofPsbt}
                    />
                  </>
                )}
                <Button
                  size="small"
                  variant="ghost"
                  disabled={working}
                  onClick={() => setClaiming(false)}
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}
          {renaming && (
            <form class="flex flex-col gap-2" onSubmit={rename}>
              <TextInput
                label={`Name for ${label}`}
                value={newName}
                placeholder="Alice, Cold, Bank…"
                maxLength={maximumKeyNameLength}
                autoFocus
                onValueChange={setNewName}
              />
              <div class="flex gap-2">
                <Button type="submit" size="small" loading={working}>
                  Save
                </Button>
                <Button
                  size="small"
                  variant="ghost"
                  disabled={working}
                  onClick={() => setRenaming(false)}
                >
                  Cancel
                </Button>
              </div>
            </form>
          )}
          {pasting && (
            <form class="flex flex-col gap-2" onSubmit={addPasted} onKeyDown={submitOnEnter}>
              <TextArea
                label={`Key for ${label}`}
                value={text}
                rows={3}
                autoFocus
                placeholder={pastePlaceholder}
                onValueChange={setText}
              />
              <div class="flex gap-2">
                <Button type="submit" size="small" loading={working}>
                  Add key
                </Button>
                <FileButton label="Open .bsms" accept=".bsms,.txt" onFile={openRecord} />
                <Button
                  size="small"
                  variant="ghost"
                  disabled={working}
                  onClick={() => setPasting(false)}
                >
                  Cancel
                </Button>
              </div>
            </form>
          )}
          {asking && (
            <form class="flex flex-col gap-2" onSubmit={addFromAccount}>
              <NumberField
                label={`${asking.name} account`}
                value={account}
                hint="A new account for each wallet."
                onValueChange={setAccount}
              />
              <div class="flex gap-2">
                <Button type="submit" size="small" loading={working}>
                  Get the key
                </Button>
                <Button
                  size="small"
                  variant="ghost"
                  disabled={working}
                  onClick={() => setAsking(null)}
                >
                  Cancel
                </Button>
              </div>
            </form>
          )}
          {conflict && (
            <Notice>Another key reached this slot first. Check with your cosigners.</Notice>
          )}
          {error && <Notice>{error}</Notice>}
        </div>
      )}
    </li>
  )
}

// Enter adds the key as it did in a one-line field; Shift+Enter starts a new line of a record.
function submitOnEnter(event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.shiftKey || event.repeat) return
  if (!(event.target instanceof HTMLTextAreaElement)) return

  event.preventDefault()
  event.target.form?.requestSubmit()
}
