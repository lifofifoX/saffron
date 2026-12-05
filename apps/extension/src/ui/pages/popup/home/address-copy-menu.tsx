import {
  BitcoinIcon,
  CopyIcon,
  CopyValue,
  menuRowClass,
  placeholderClass,
  ShieldIcon,
} from '@saffron/ui'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { ReceiveAnswer } from '../../../../shared/wallet-types'
import { MarkTile, tileSizes } from '../../../components/mark-tile'
import { MenuShell } from '../../../components/menu'
import { useScreenPlace } from '../../../hooks/screen-place'
import {
  activeSyncTarget,
  activeWallet,
  appState,
  errorMessage,
  perform,
  snapshot,
} from '../../../stores/app'
import {
  currentReceiveContext,
  isCurrentReceiveContext,
  namesShownAddress,
  toldPaymentAddress,
} from '../../../stores/receive-addresses'

type AddressTone = 'ordinals' | 'bitcoin'

const replyTones: Record<AddressTone, string> = {
  ordinals: 'text-ordinals',
  bitcoin: 'text-bitcoin',
}

const toneMarks = { ordinals: ShieldIcon, bitcoin: BitcoinIcon }

// How long a copied row shows its reply before the menu closes.
export const closeMilliseconds = 500

// Wider than the button's own side of the header, so it drops from the header's right edge, where
// it fits a narrow side panel too.
const panelClass = [
  'mr-4 w-72 max-w-[calc(100vw-2rem)]',
  '[position-area:bottom_span-all] [justify-self:end]',
].join(' ')

// The menu starts closed when the wallet or network changes.
export function AddressCopyMenu() {
  return <WalletCopyMenu key={activeSyncTarget.value ?? ''} />
}

function WalletCopyMenu() {
  const rows = useRef<HTMLDivElement>(null)
  const closing = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [open, setOpen] = useState(false)
  // Undefined until the service worker answers, and again each time the menu closes.
  const [addresses, setAddresses] = useState<ReceiveAnswer | undefined>(undefined)
  // Why the rows didn't come, and why the last copy copied nothing: rows that come leave the
  // second standing, and rows that don't come say why in its place.
  const [readProblem, setReadProblem] = useState<string | null>(null)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [refusals, setRefusals] = useState(0)
  const singleAddress = activeWallet.value?.layout === 'single-address'
  const syncedAt = snapshot.value?.syncedAt
  const primary = appState.value?.primaryOrdinalsAddress
  const told = toldPaymentAddress()
  const problem = readProblem ?? refusal
  const inFront = useScreenPlace() === 'front'

  // Asked for as the menu opens, again after each sync while it is open, which may have found
  // the Bitcoin address used, and again after the wallet refuses a copy, whose rows are old. The
  // keyboard can leave the menu open as it opens another screen: kept behind that screen, it asks
  // for nothing, and asks again as Home comes back in front.
  useLayoutEffect(() => {
    let current = true

    if (!open || !inFront) return

    const context = currentReceiveContext()

    perform('wallet.receiveAddresses', { listsPayments: false, issuePayment: false })
      .then((next) => {
        if (!current || (context && !isCurrentReceiveContext(context))) return

        setAddresses(next)
        setReadProblem(null)
      })
      .catch((caught) => {
        if (!current || (context && !isCurrentReceiveContext(context))) return

        setAddresses(undefined)
        setReadProblem(errorMessage(caught))
      })

    return () => {
      current = false
    }
  }, [open, inFront, syncedAt, refusals, primary, told])

  // The rows come after the menu opened, which focuses its first row only if it has one.
  const current = addresses && namesShownAddress(addresses) ? addresses : null
  const payment = current?.payment
  const showsPrimary =
    current &&
    (told?.lastRecoverableOrdinalsIndex === undefined ||
      current.ordinalsIndex <= told.lastRecoverableOrdinalsIndex) &&
    (singleAddress || !primary || current.ordinals === primary)
  const loaded = Boolean(current && (showsPrimary || payment))

  useEffect(() => {
    if (!open || !loaded || rows.current?.contains(document.activeElement)) return

    rows.current?.querySelector('button')?.focus()
  }, [open, loaded])

  useEffect(() => () => clearTimeout(closing.current), [])

  function toggled(nowOpen: boolean) {
    setOpen(nowOpen)
    if (nowOpen) return

    clearTimeout(closing.current)
    setAddresses(undefined)
    setReadProblem(null)
    setRefusal(null)
  }

  function closeSoon(close: () => void) {
    clearTimeout(closing.current)
    closing.current = setTimeout(close, closeMilliseconds)
  }

  async function checkPayment(index: number, address: string) {
    clearTimeout(closing.current)
    setRefusal(null)
    try {
      await perform('wallet.issueReceiveAddress', { paymentIndex: index, address })
    } catch (caught) {
      copyRefused(caught)
      throw caught
    }
  }

  function copyRefused(caught: unknown) {
    clearTimeout(closing.current)
    setRefusal(errorMessage(caught))
    setRefusals((count) => count + 1)
  }

  return (
    <MenuShell
      label="Copy address"
      icon={<CopyIcon />}
      panelClass={panelClass}
      opensOnHover
      onToggle={toggled}
    >
      {(close) => (
        <div ref={rows} class="flex flex-col">
          {open && addresses !== null && !loaded && !problem && (
            <LoadingRows singleAddress={singleAddress} />
          )}
          {current && showsPrimary && (
            <AddressCopyRow
              key={current.ordinals}
              name={singleAddress ? 'Address' : 'Protected'}
              label={singleAddress ? 'Copy address' : 'Copy protected address'}
              address={current.ordinals}
              tone={singleAddress ? 'bitcoin' : 'ordinals'}
              onCopied={() => closeSoon(close)}
            />
          )}
          {!singleAddress && current && payment && (
            <AddressCopyRow
              key={payment}
              name="Bitcoin"
              label="Copy Bitcoin address"
              address={payment}
              tone="bitcoin"
              before={() => checkPayment(current.paymentIndex, payment)}
              onCopied={() => closeSoon(close)}
            />
          )}
          {problem && (
            <p role="alert" class="px-2.5 py-2 text-xs text-danger">
              {problem}
            </p>
          )}
        </div>
      )}
    </MenuShell>
  )
}

type AddressCopyRowProps = {
  name: string
  label: string
  address: string
  tone: AddressTone
  before?: (() => Promise<void>) | undefined
  onCopied: () => void
}

function AddressCopyRow({ name, label, address, tone, before, onCopied }: AddressCopyRowProps) {
  const Mark = toneMarks[tone]
  return (
    <CopyValue
      value={address}
      label={label}
      role="menuitem"
      rowClass={menuRowClass}
      valueClass="text-xs text-content-muted"
      name={<span class="font-medium">{name}</span>}
      tone={replyTones[tone]}
      onCopied={onCopied}
      {...(before && { before })}
    >
      <MarkTile tone={tone}>
        <Mark size={tileSizes.row.mark} />
      </MarkTile>
    </CopyValue>
  )
}

// Each placeholder is as tall as the row that takes its place, so the menu keeps its height.
function LoadingRows({ singleAddress }: { singleAddress: boolean }) {
  return (
    <div role="status" class="flex flex-col">
      <span class="sr-only">Loading</span>
      <span class="px-2.5 py-2">
        <span class={`h-9 ${placeholderClass}`} />
      </span>
      {!singleAddress && (
        <span class="px-2.5 py-2">
          <span class={`h-9 ${placeholderClass}`} />
        </span>
      )}
    </div>
  )
}
