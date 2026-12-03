import { ChevronLeftIcon, Notice } from '@saffron/ui'
import type { ComponentChildren, RefObject } from 'preact'
import { canGoBack, goBack } from '../stores/navigation'
import { IconButton } from './icon-button'
import { WalletHeader, type WalletHeaderMode } from './wallet-header'

type ScreenProps = {
  title: string
  footer?: ComponentChildren
  error?: string | null // shown above the footer, so it stays in view however far the page scrolls
  showBack?: boolean
  // What Back does where that isn't the screen before: Review's cancels the send, and the page of
  // Receive's protected addresses goes back to Receive.
  onBack?: () => void
  // Pins the active wallet's bar above the title on wallet-scoped screens.
  walletHeader?: WalletHeaderMode
  showCopyAddress?: boolean // false on Receive and its address pages, which have their own copy buttons
  scrollArea?: RefObject<HTMLElement | null> // for a screen that measures how far it has scrolled
  children: ComponentChildren
}

// A footer's actions, under a hairline that marks where the content scrolling above them ends.
export const footerClass = 'flex shrink-0 flex-col gap-2 border-t border-line px-4 pt-3 pb-4'

export function Screen({
  title,
  footer,
  error,
  showBack = true,
  onBack,
  walletHeader,
  showCopyAddress = true,
  scrollArea,
  children,
}: ScreenProps) {
  // A page with a Back of its own has somewhere to go, whatever the screens before it are.
  const back = onBack ?? (canGoBack.value ? goBack : null)

  return (
    <div class="flex h-full flex-col">
      {walletHeader ? (
        <header class="shrink-0">
          <WalletHeader mode={walletHeader} showCopyAddress={showCopyAddress} bordered />
          <div class="flex h-10 items-center gap-0.5 px-2.5">
            {showBack && back && (
              <IconButton label="Back" onClick={back}>
                <ChevronLeftIcon />
              </IconButton>
            )}
            <h1 class="flex-1 truncate px-1.5 text-[15px] font-semibold">{title}</h1>
          </div>
        </header>
      ) : (
        <header class="flex h-13 shrink-0 items-center gap-0.5 px-2.5">
          {showBack && back && (
            <IconButton label="Back" onClick={back}>
              <ChevronLeftIcon />
            </IconButton>
          )}
          <h1 class="flex-1 truncate px-1.5 text-base font-semibold">{title}</h1>
        </header>
      )}
      <main
        ref={scrollArea ?? null}
        class="flex flex-1 flex-col gap-4 overflow-y-auto px-4 pt-1 pb-4"
      >
        {children}
      </main>
      {(footer || error) && (
        <footer class={footerClass}>
          {error && <Notice>{error}</Notice>}
          {footer}
        </footer>
      )}
    </div>
  )
}
