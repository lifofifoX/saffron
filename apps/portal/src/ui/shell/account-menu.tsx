import { ChevronDownIcon, openerClass } from '@saffron/ui'
import { useId } from 'preact/hooks'
import { accountLabel } from '../../account/account-label'
import type { PortalSession } from '../../account/session'
import { MenuButton, MenuPanel, menuItemClass } from '../components/menu'

type AccountMenuProps = {
  session: Pick<PortalSession, 'account' | 'fingerprint'>
  signingOut: boolean
  onSignOut: () => void
}

// The signed-in account pill in the workspace header, opening sign-out.
export function AccountMenu({ session, signingOut, onSignOut }: AccountMenuProps) {
  const id = useId()
  const { source, identifier } = accountLabel(session)

  return (
    <>
      <MenuButton
        menu={id}
        anchor="account"
        class={`${openerClass} h-8 rounded-control border border-line bg-surface px-2.5 text-[12.5px] text-content-muted hover:border-edge-strong hover:text-content`}
      >
        <span aria-hidden="true" class="size-1.5 shrink-0 rounded-full bg-success" />
        <span
          class="truncate max-sm:sr-only"
          title={session.fingerprint ? 'Master key fingerprint' : undefined}
          data-testid="portal-account"
        >
          {source && <span class="font-medium text-content">{source}</span>}
          {source && identifier ? ' ' : null}
          {identifier && <span class="font-mono">{identifier}</span>}
        </span>
        <span class="shrink-0 text-content-faint">
          <ChevronDownIcon size={13} />
        </span>
      </MenuButton>
      <MenuPanel id={id} anchor="account" label="Account" role="menu" side="right" class="min-w-44">
        {(close) => (
          <button
            type="button"
            role="menuitem"
            disabled={signingOut}
            class={menuItemClass}
            onClick={() => {
              close()
              onSignOut()
            }}
          >
            Sign out
          </button>
        )}
      </MenuPanel>
    </>
  )
}
