import type { ProposalDraftPayment } from '@saffron/provider'
import { useState } from 'preact/hooks'
import type { OperationMap } from '../../messaging/operations'
import type { CosignedPath, PortalRecipientWarning } from '../../shared/wallet-types'
import { activeWallet, errorMessage, perform } from '../stores/app'
import { currentScreen } from '../stores/navigation'
import { sendDrafts } from '../stores/send-draft'

type RecipientConfirmation = {
  warning: PortalRecipientWarning
  current: () => boolean
  confirm: () => Promise<void>
}

export type PortalOpener = {
  open: () => Promise<void>
  handOver: (draftKey: string, draft: ProposalDraftPayment, path: CosignedPath) => Promise<void>
  opening: boolean
  error: string | null
  confirmation: RecipientConfirmation | null
  dismiss: () => void
}

// Opens a miniscript wallet in the portal, in a new tab, or hands it a one-time spend draft along
// a path with cosigners, with the portal Send showed for that path.
export function usePortalOpener(walletId: string | null): PortalOpener {
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState<RecipientConfirmation | null>(null)

  async function request(
    options: Omit<OperationMap['wallet.openInPortal']['request'], 'walletId'>,
  ) {
    if (!walletId) return null

    setOpening(true)
    setError(null)

    try {
      return await perform('wallet.openInPortal', { walletId, ...options })
    } catch (caught) {
      setError(errorMessage(caught))
      return null
    } finally {
      setOpening(false)
    }
  }

  async function handOver(draftKey: string, draft: ProposalDraftPayment, path: CosignedPath) {
    const origin = currentScreen.value
    const submitted = sendDrafts.value[draftKey]
    const current = () =>
      activeWallet.value?.id === walletId &&
      currentScreen.value === origin &&
      sendDrafts.value[draftKey] === submitted

    async function submit(checkedRecipient?: PortalRecipientWarning) {
      setPending(null)
      if (!current()) return
      const warning = await request({
        draft,
        shown: path.portal,
        ...(checkedRecipient && { checkedRecipient }),
      })
      if (warning && current()) {
        setPending({ warning, current, confirm: () => submit(warning) })
      }
    }

    await submit()
  }

  return {
    open: async () => {
      await request({})
    },
    handOver,
    opening,
    error,
    confirmation: pending?.current() ? pending : null,
    dismiss: () => setPending(null),
  }
}
