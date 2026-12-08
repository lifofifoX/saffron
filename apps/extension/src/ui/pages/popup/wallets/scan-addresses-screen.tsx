import type { AddressScanRange } from '@saffron/core'
import {
  Badge,
  Button,
  CheckIcon,
  fieldClasses,
  formatBitcoin,
  groupClass,
  inscriptionNoun,
  Spinner,
} from '@saffron/ui'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { browser } from 'wxt/browser'
import { addressScanRanges } from '../../../../shared/address-scan-ranges'
import { sessionKeys } from '../../../../shared/storage-keys'
import type {
  AddressScanResult,
  AddressScanState,
  ChainScanState,
  SeedScanChain,
} from '../../../../shared/wallet-types'
import { Screen } from '../../../components/screen'
import { SyncErrorCard } from '../../../components/sync-error-card'
import { SyncingPlaceholder } from '../../../components/syncing-placeholder'
import {
  activeNetwork,
  activeWallet,
  applySnapshot,
  errorMessage,
  inscriptionAddressesSetting,
  perform,
  snapshotSyncedAt,
  syncError,
  syncing,
  syncWallet,
} from '../../../stores/app'
import { resetTo } from '../../../stores/navigation'
import { SettingsSection } from '../settings-section'

const chainRows: readonly { key: SeedScanChain; label: string; dot: string }[] = [
  { key: 'receive', label: 'Bitcoin receive', dot: 'bg-bitcoin' },
  { key: 'change', label: 'Bitcoin change', dot: 'bg-bitcoin' },
  { key: 'ordinals', label: 'Protected', dot: 'bg-ordinals' },
]

export function ScanAddressesScreen() {
  const wallet = activeWallet.value
  const walletId = wallet?.id ?? null
  const network = activeNetwork.value
  const syncedAt = snapshotSyncedAt.value
  const failed = syncError.value !== null
  const [scanState, setScanState] = useState<AddressScanState | null>(null)
  const [checking, setChecking] = useState<Record<SeedScanChain, AddressScanRange | null> | null>(
    null,
  )
  const [result, setResult] = useState<AddressScanResult | null>(null)
  const [recheckIndex, setRecheckIndex] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const scanning = checking !== null
  const scanningRef = useRef(false)
  const mountedRef = useRef(true)
  const requestIdRef = useRef(0)
  const appliedSyncedAtRef = useRef<number | undefined>(undefined)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useLayoutEffect(() => {
    requestIdRef.current += 1
    scanningRef.current = false
    appliedSyncedAtRef.current = undefined
    setScanState(null)
    setChecking(null)
    setResult(null)
    setRecheckIndex(null)
    setError(null)
  }, [walletId, network])

  useLayoutEffect(() => {
    if (wallet?.kind !== 'mnemonic') {
      resetTo({ name: 'home' })
      return
    }

    let current = true
    function load() {
      if (scanningRef.current) return
      const startedRequest = ++requestIdRef.current
      const isCurrent = () => current && requestIdRef.current === startedRequest

      perform('wallet.addressScanState', null).then(
        (loaded) => {
          if (!isCurrent()) return

          setScanState(loaded)
          setError(null)
        },
        (caught: unknown) => {
          if (isCurrent()) setError(errorMessage(caught))
        },
      )
    }

    // An empty scan can finish after its screen closes. Only its cursor write tells a
    // reopened screen that the next range moved, since it produced no snapshot.
    function onChanged(changes: Record<string, unknown>) {
      if (sessionKeys.addressScans in changes) load()
    }
    browser.storage.session.onChanged.addListener(onChanged)
    if (syncedAt === undefined || syncedAt !== appliedSyncedAtRef.current) load()

    return () => {
      current = false
      browser.storage.session.onChanged.removeListener(onChanged)
    }
  }, [walletId, wallet?.kind, network, syncedAt])

  useEffect(() => {
    if (wallet?.kind !== 'mnemonic' || !scanState || scanState.scanned) return
    if (!syncing.value && !syncError.value) void syncWallet()
  }, [wallet?.kind, scanState?.scanned])

  if (wallet?.kind !== 'mnemonic') return null

  const activeRanges = checking ?? (scanState && addressScanRanges(scanState, null))
  const nextCount = activeRanges ? largestBatchSize(activeRanges) : 0
  const allAtLimit = Boolean(scanState?.scanned && !scanning && nextCount === 0)
  const totalFound = result ? countFound(result.found) : 0
  const recheckLimit = scanState
    ? Math.min(
        scanState.maximumIndex,
        Math.max(...Object.values(scanState.chains).map((chain) => chain.scannedThrough)),
      )
    : -1
  const indexText = recheckIndex ?? String(scanState?.batchSize ?? '')
  const recheckFrom = indexText === '' ? Number.NaN : Number(indexText)
  const recheckCount = scanState ? largestBatchSize(addressScanRanges(scanState, recheckFrom)) : 0

  async function scan(from: number | null) {
    if (scanningRef.current || !scanState?.scanned) return
    const planned = addressScanRanges(scanState, from)
    if (largestBatchSize(planned) === 0) return

    const startedRequest = ++requestIdRef.current

    scanningRef.current = true
    setChecking(planned)
    setResult(null)
    setError(null)

    try {
      const answer = await perform(
        'wallet.scanMoreAddresses',
        from === null ? null : { recheckFrom: from },
      )

      if (!mountedRef.current || requestIdRef.current !== startedRequest) return

      if (answer.snapshot) {
        appliedSyncedAtRef.current = answer.snapshot.syncedAt
        applySnapshot(answer.snapshot)
      }

      setScanState(answer.state)
      setResult(answer)
    } catch (caught) {
      if (!mountedRef.current || requestIdRef.current !== startedRequest) return

      setError(errorMessage(caught))
    } finally {
      if (mountedRef.current && requestIdRef.current === startedRequest) {
        scanningRef.current = false
        setChecking(null)
      }
    }
  }

  const buttonLabel = scanning
    ? `Scanning ${nextCount} ${addressNoun(nextCount)}…`
    : allAtLimit
      ? 'Scan limit reached'
      : nextCount > 0
        ? `Scan next ${nextCount} ${addressNoun(nextCount)}`
        : `Scan next ${scanState?.batchSize ?? 20} addresses`

  const sectionAside = scanning ? (
    <span role="status" class="flex items-center gap-1.5 text-xs text-content-muted">
      <Spinner size="small" />
      Scanning…
    </span>
  ) : result && totalFound > 0 ? (
    <Badge tone="success">+{totalFound.toLocaleString('en-US')} found</Badge>
  ) : (
    <span class="text-xs text-content-faint">Scanned</span>
  )

  return (
    <Screen
      title="Scan addresses"
      walletHeader="full"
      showCopyAddress={false}
      error={error}
      footer={
        scanState &&
        (scanState.scanned || !failed) && (
          <Button
            fullWidth
            variant="secondary"
            loading={scanning}
            disabled={!scanState.scanned || allAtLimit}
            onClick={() => scan(null)}
          >
            {buttonLabel}
          </Button>
        )
      }
    >
      <p class="text-sm text-content-muted">
        Check higher derivation paths for funds beyond the default{' '}
        {`${scanState?.batchSize ?? 20}-address`} scan.
      </p>

      {!scanState && !error && <SyncingPlaceholder />}

      {scanState && !scanState.scanned && (
        <>
          <SyncErrorCard />
          {!failed && (
            <div class={`overflow-hidden ${groupClass}`}>
              <div class="h-0.5 w-full overflow-hidden bg-surface-high" aria-hidden="true">
                <div class="h-full scan-sweep" />
              </div>
              <div
                role="status"
                class="flex items-center gap-2.5 px-3.5 py-3 text-sm text-content-muted"
              >
                <Spinner size="small" />
                Finishing initial scan…
              </div>
            </div>
          )}
        </>
      )}

      {scanState?.scanned && (
        <>
          <SettingsSection title="Derivation paths" aside={sectionAside}>
            <div class={`overflow-hidden ${groupClass}`}>
              <div
                aria-hidden="true"
                data-testid="scan-progress"
                class={`h-0.5 w-full overflow-hidden bg-surface-high transition-opacity duration-200 ${scanning ? 'opacity-100' : 'opacity-0'}`}
              >
                {scanning && <div class="h-full scan-sweep" />}
              </div>
              <ul class="divide-y divide-line" aria-label="Derivation paths">
                {chainRows.map(({ key, label, dot }) => (
                  <PathRow
                    key={key}
                    chainKey={key}
                    label={label}
                    dot={dot}
                    chain={scanState.chains[key]}
                    checking={checking ? checking[key] : null}
                    foundCount={!scanning && result ? result.found[key].length : 0}
                  />
                ))}
              </ul>
            </div>
          </SettingsSection>

          {!scanning && result && (
            <ScanOutcome
              result={result}
              totalFound={totalFound}
              showsPrimaryOnly={inscriptionAddressesSetting.value === 'primary'}
            />
          )}

          {allAtLimit ? (
            <p class="text-xs text-content-muted">
              Every path has been scanned through index{' '}
              {scanState.maximumIndex.toLocaleString('en-US')}.
            </p>
          ) : (
            <p class="text-xs leading-relaxed text-content-muted">
              Regular sync keeps watching each address found and checks the next{' '}
              {scanState.batchSize} addresses on its path.
            </p>
          )}
          {recheckLimit >= scanState.batchSize && (
            <details class={`px-3.5 py-3 ${groupClass}`}>
              <summary class="cursor-pointer text-sm font-medium text-content">
                Recheck earlier addresses
              </summary>
              <div class="mt-3 flex flex-wrap items-end gap-2">
                <label class="flex flex-col gap-1 text-xs text-content-muted">
                  Starting index (0–{recheckLimit.toLocaleString('en-US')})
                  <input
                    type="number"
                    min={0}
                    max={recheckLimit}
                    disabled={scanning}
                    value={indexText}
                    onInput={(event) => setRecheckIndex(event.currentTarget.value)}
                    class={`h-8 w-28 px-2 font-mono text-sm text-content ${fieldClasses(false)}`}
                  />
                </label>
                <Button
                  size="small"
                  variant="secondary"
                  disabled={scanning || recheckCount === 0}
                  onClick={() => scan(recheckFrom)}
                >
                  {recheckCount > 0
                    ? `Recheck ${recheckCount === 1 ? 'index' : 'indexes'} ${formatRange({ start: recheckFrom, end: recheckFrom + recheckCount - 1 })}`
                    : 'Recheck addresses'}
                </Button>
              </div>
            </details>
          )}
        </>
      )}
    </Screen>
  )
}

type PathRowProps = {
  chainKey: SeedScanChain
  label: string
  dot: string
  chain: ChainScanState
  checking: AddressScanRange | null
  foundCount: number
}

function PathRow({ chainKey, label, dot, chain, checking, foundCount }: PathRowProps) {
  const busy = checking !== null
  const statusLine =
    chain.next === null
      ? 'Limit reached'
      : chain.usedCount === 0
        ? 'None used'
        : `${chain.usedCount.toLocaleString('en-US')} used`

  return (
    <li
      data-testid={`scan-row-${chainKey}`}
      class={`flex min-h-14 items-center justify-between gap-3 px-3.5 py-2.5 transition-colors duration-200 ${busy ? 'bg-surface-raised/60' : ''}`}
    >
      <div class="flex min-w-0 flex-col gap-0.5">
        <span class="flex items-center gap-2 text-sm font-medium">
          <span
            aria-hidden="true"
            class={`size-1.5 shrink-0 rounded-full ${dot} ${busy ? 'motion-safe:animate-pulse' : ''}`}
          />
          <span class="truncate">{label}</span>
        </span>
        <span class="truncate pl-3.5 font-mono text-xs text-content-muted">{chain.path}</span>
      </div>
      <div class="flex shrink-0 flex-col items-end gap-0.5 text-right tabular-nums">
        {busy ? (
          <>
            <span class="inline-flex items-center gap-1.5 font-mono text-xs font-medium text-content">
              <Spinner size="small" />
              {formatRange(checking)}
            </span>
            <span class="text-[11px] text-content-muted">Checking</span>
          </>
        ) : (
          <>
            <span class="inline-flex items-center gap-1.5">
              {foundCount > 0 && (
                <Badge tone="success">+{foundCount.toLocaleString('en-US')}</Badge>
              )}
              <span class="font-mono text-xs font-medium text-content">
                0–{chain.scannedThrough.toLocaleString('en-US')}
              </span>
            </span>
            <span class="text-[11px] text-content-faint">{statusLine}</span>
          </>
        )}
      </div>
    </li>
  )
}

function ScanOutcome({
  result,
  totalFound,
  showsPrimaryOnly,
}: {
  result: AddressScanResult
  totalFound: number
  showsPrimaryOnly: boolean
}) {
  if (totalFound === 0) {
    return (
      <p
        role="status"
        data-testid="scan-result"
        class="rounded-control border border-edge bg-surface-raised px-3 py-2.5 text-xs text-content-muted"
      >
        {result.snapshot
          ? 'This wallet already tracks every used address in this batch.'
          : emptyScanMessage(result.checked)}
      </p>
    )
  }

  return (
    <div
      role="status"
      data-testid="scan-result"
      class="flex flex-col gap-1 rounded-control border border-success/30 bg-success/10 px-3 py-2.5 text-xs"
    >
      <p class="flex items-center gap-1.5 font-medium text-content">
        <span class="text-success" aria-hidden="true">
          <CheckIcon size={14} />
        </span>
        Found {totalFound.toLocaleString('en-US')} used {addressNoun(totalFound)}
      </p>
      <p class="text-content-muted tabular-nums">{foundDetail(totalFound, result)}</p>
      {result.foundOrdinalsCoins > 0 && showsPrimaryOnly && (
        <p class="text-content-muted">Settings can list coins on other protected addresses too.</p>
      )}
    </div>
  )
}

function foundDetail(totalFound: number, result: AddressScanResult): string {
  const sats = BigInt(result.foundSats)
  const inscriptions = result.foundInscriptions
  const unindexed = result.foundUnindexedCoins
  const parts: string[] = []

  if (sats > 0n) parts.push(`${formatBitcoin(sats)} BTC`)
  if (inscriptions > 0 || unindexed > 0) {
    const noun = inscriptionNoun(inscriptions)
    parts.push(`${inscriptions.toLocaleString('en-US')} ${unindexed > 0 ? 'known ' : ''}${noun}`)
  }

  if (parts.length === 0) {
    return `No unspent balance on ${totalFound === 1 ? 'this address' : 'these addresses'}.`
  }

  const holdings = `${totalFound === 1 ? 'This address holds' : 'These addresses hold'} ${parts.join(' and ')}.`
  if (unindexed === 0) return holdings
  return `${holdings} ${unindexed.toLocaleString('en-US')} ${unindexed === 1 ? 'coin is' : 'coins are'} awaiting indexing.`
}

function emptyScanMessage(checked: Record<SeedScanChain, AddressScanRange | null>): string {
  const paths = chainRows.flatMap(({ key, label }) => {
    const range = checked[key]
    if (!range) return []
    const indexes = `${range.start === range.end ? 'index' : 'indexes'} ${formatRange(range)}`
    return [{ label, indexes }]
  })
  const list = new Intl.ListFormat('en-US', { type: 'disjunction' })
  const first = paths[0]
  if (first && paths.every((path) => path.indexes === first.indexes)) {
    return `No activity found at ${first.indexes} on ${list.format(paths.map((path) => path.label))}.`
  }
  return `No activity found on ${list.format(paths.map((path) => `${path.label} (${path.indexes})`))}.`
}

function formatRange(range: AddressScanRange): string {
  const start = range.start.toLocaleString('en-US')
  const end = range.end.toLocaleString('en-US')

  return range.start === range.end ? start : `${start}–${end}`
}

function largestBatchSize(ranges: Record<SeedScanChain, AddressScanRange | null>): number {
  let largest = 0

  for (const range of Object.values(ranges)) {
    if (range) largest = Math.max(largest, range.end - range.start + 1)
  }

  return largest
}

function countFound(found: Record<SeedScanChain, readonly number[]>): number {
  return found.receive.length + found.change.length + found.ordinals.length
}

function addressNoun(count: number): string {
  return count === 1 ? 'address' : 'addresses'
}
