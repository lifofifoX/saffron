import { Button, Notice } from '@saffron/ui'
import { describeHandoff } from '../../../../shared/portal-sharing'
import type { CosignedPath } from '../../../../shared/wallet-types'
import { ConfirmSheet } from '../../../components/confirm-sheet'
import { PortalRecipientNotice } from '../../../components/portal-recipient-notice'
import type { PortalOpener } from '../../../hooks/portal-opener'

type ContinueInPortalProps = {
  path: CosignedPath
  portal: PortalOpener
  opening: boolean
  disabled: boolean
}

// A footer's action for a path with cosigners, under where the payment goes and what the portal
// gets with it. The disclosure stays in the footer, in view however far the form scrolls.
// A host has no spaces to wrap at, and one too long for the line
// would hide its end, which is what says whose portal it is.
export function ContinueInPortal({ path, portal, opening, disabled }: ContinueInPortalProps) {
  const warning = portal.confirmation?.warning
  return (
    <>
      <div class="wrap-anywhere" data-testid="cosigned-handoff-hint">
        {path.portal.shared ? (
          <p class="text-xs text-content-muted">{describeHandoff(path.portal)}</p>
        ) : (
          <Notice tone="warning">{describeHandoff(path.portal)}</Notice>
        )}
      </div>
      <Button type="submit" fullWidth loading={opening} disabled={disabled}>
        Continue in portal
      </Button>
      <ConfirmSheet
        open={Boolean(warning)}
        title={warning?.check.kind === 'lookalike' ? 'Compare addresses' : 'Check address lane'}
        confirmLabel="I checked this address"
        onClose={portal.dismiss}
        onConfirm={() => portal.confirmation?.confirm()}
      >
        {warning && <PortalRecipientNotice warning={warning} />}
      </ConfirmSheet>
    </>
  )
}
