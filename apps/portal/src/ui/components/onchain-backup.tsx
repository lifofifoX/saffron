import type { MiniscriptNetwork } from '@saffron/miniscript'
import { Button, Notice, shortTransactionId } from '@saffron/ui'
import { useEffect, useState } from 'preact/hooks'
import { ordUrl } from '../../config'
import {
  backUpOnChain,
  finishBackup,
  type WaitingBackup,
  waitingBackup,
  walletBackupOnChain,
} from '../../onchain/onchain-backup'
import { saffronInBrowser } from '../../saffron'
import type { BuiltWallet } from '../../setup/wallet-setup'
import { errorMessage } from '../error-message'

type Lookup =
  | { kind: 'checking' }
  | { kind: 'kept'; inscriptionId: string }
  | { kind: 'missing' }
  | { kind: 'failed'; message: string }

const shownIdLength = 12

// The wallet's backup inscribed for good, in a block, which each member's key finds and opens
// again. A backup Saffron paid for while this page was closed is revealed here first, and one that
// still waits, for its payment or for a block, says what this browser knows of it.
export function OnChainBackup({
  wallet,
  network,
}: {
  wallet: BuiltWallet
  network: MiniscriptNetwork
}) {
  const [lookup, setLookup] = useState<Lookup>({ kind: 'checking' })
  // Read when a look or a payment ends, so the row doesn't change under a payment still open.
  const [waiting, setWaiting] = useState<WaitingBackup | null>(null)
  const [running, setRunning] = useState<'check' | 'pay' | null>(null)
  // Whether the last look ended: until one does, a backup may be kept, so none is paid for.
  const [looked, setLooked] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const hasSaffron = saffronInBrowser() !== null
  const { analysis } = wallet

  async function lookUp(): Promise<string | null> {
    const finished = await finishBackup(analysis.checksum, network, 0)

    return finished ?? (await walletBackupOnChain(analysis, network, wallet.record.createdAtHeight))
  }

  useEffect(() => {
    let current = true

    lookUp().then(
      (inscriptionId) => {
        if (current) found(inscriptionId)
      },
      (caught: unknown) => {
        if (current) fail(errorMessage(caught))
      },
    )

    return () => {
      current = false
    }
  }, [analysis, network])

  function found(inscriptionId: string | null) {
    setLooked(true)
    show(inscriptionId)
  }

  // A backup that waits keeps its row, so Check again is there to look once more.
  function fail(message: string) {
    if (!waitingBackup(analysis.checksum)) return setLookup({ kind: 'failed', message })

    setLooked(false)
    setError(message)
    show(null)
  }

  function show(inscriptionId: string | null) {
    setWaiting(waitingBackup(analysis.checksum))
    setLookup(inscriptionId ? { kind: 'kept', inscriptionId } : { kind: 'missing' })
  }

  async function check() {
    setRunning('check')
    setError(null)
    await lookUp().then(found, (caught: unknown) => fail(errorMessage(caught)))
    setRunning(null)
  }

  async function pay() {
    setRunning('pay')
    setError(null)

    try {
      show(await backUpOnChain(wallet, network, waiting !== null))
    } catch (caught) {
      setError(errorMessage(caught))
      show(null)
    } finally {
      setRunning(null)
    }
  }

  if (lookup.kind === 'checking') {
    return <p class="text-xs text-content-muted">Looking for the backup on chain…</p>
  }

  if (lookup.kind === 'failed') return <Notice tone="danger">{lookup.message}</Notice>

  if (lookup.kind === 'kept') {
    return (
      <p class="text-sm" data-testid="onchain-backup">
        Inscribed for good in{' '}
        <a
          class="font-mono underline"
          href={`${ordUrl(network)}/inscription/${lookup.inscriptionId}`}
          target="_blank"
          rel="noreferrer"
        >
          {lookup.inscriptionId.slice(0, shownIdLength)}…
        </a>
        , where each cosigner's key alone finds and opens it.
      </p>
    )
  }

  const pays = hasSaffron && looked && waiting?.stage !== 'revealed'

  return (
    <>
      {waiting && (
        <p class="text-sm" data-testid="onchain-backup-waiting">
          {describeWaiting(waiting)}
        </p>
      )}
      <div class="flex gap-2">
        {waiting && (
          <Button
            variant="secondary"
            loading={running === 'check'}
            disabled={running !== null}
            onClick={check}
          >
            Check again
          </Button>
        )}
        {pays && (
          <Button
            variant={waiting ? 'ghost' : 'secondary'}
            loading={running === 'pay'}
            disabled={running !== null}
            onClick={pay}
          >
            {waiting?.stage === 'paid' ? 'Pay again' : 'Back up on chain'}
          </Button>
        )}
      </div>
      {!hasSaffron && !waiting && (
        <p class="text-sm text-content-muted">
          Open this page with Saffron to back it up on chain.
        </p>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
      {(pays || !waiting) && (
        <div class="flex flex-col gap-1 text-xs">
          <p class="text-content-muted">
            Saffron pays to inscribe the backup where nobody can spend it; keep the file too.
          </p>
          {/* Saffron can't know the reveal burns whatever reaches the commit, so its window says
              only that an inscription may end up with the recipient. */}
          {pays && (
            <p class="text-warning">
              If Saffron warns that the payment spends an inscription, reject it; the backup would
              destroy the inscription.
            </p>
          )}
          <p class="text-warning">
            Anyone who learns one cosigner's xpub can read this wallet there.
          </p>
        </div>
      )}
    </>
  )
}

function describeWaiting(waiting: WaitingBackup): string {
  switch (waiting.stage) {
    case 'revealed':
      return 'This backup is inscribed, and waits for a block to confirm it.'
    case 'paid':
      return `Saffron paid for this backup in ${shortTransactionId(waiting.commitTxid)}, and it isn't inscribed yet.`
    case 'asked':
      return "Saffron was asked to pay for this backup, and this page hasn't heard its answer."
  }
}
