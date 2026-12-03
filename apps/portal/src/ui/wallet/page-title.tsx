import { ChevronLeftIcon } from '@saffron/ui'
import type { ComponentChildren } from 'preact'
import { iconButtonClass } from '../components/icon-button-class'
import { Link } from '../components/link'
import { type WalletSection, walletPath } from '../routes'

type PageTitleProps = {
  walletId: string
  title: string
  back?: WalletSection // where the arrow leads, the wallet's page unless said
  children?: ComponentChildren // at the row's end
}

// What heads a page under a wallet's own: its name and an arrow back.
export function PageTitle({
  walletId,
  title,
  back = { kind: 'overview' },
  children,
}: PageTitleProps) {
  return (
    <div class="flex items-center gap-1">
      <Link href={walletPath(walletId, back)} label="Back" class={`-ml-2 ${iconButtonClass}`}>
        <ChevronLeftIcon size={18} />
      </Link>
      <h2 class="min-w-0 flex-1 text-[20px] leading-tight font-semibold tracking-tight">{title}</h2>
      {children && <div class="-mr-2 flex shrink-0">{children}</div>}
    </div>
  )
}
