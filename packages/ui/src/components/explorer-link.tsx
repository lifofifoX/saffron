import type { ComponentChildren } from 'preact'
import { ArrowUpRightIcon } from './icons'

type ExplorerLinkProps = {
  url: string | null // transactionUrl or outputUrl; null on a network with no explorer
  children: ComponentChildren
  icon?: boolean // false when ExplorerIconLink stands beside the value
  testId?: string
}

const explorerTitle = 'Open on mempool.space'

// A transaction or coin on mempool.space, in a new tab; just the text where there's no explorer.
export function ExplorerLink({ url, children, icon = true, testId }: ExplorerLinkProps) {
  if (!url) return <>{children}</>

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title={explorerTitle}
      class="underline-offset-2 hover:text-content hover:underline"
      data-testid={testId}
    >
      {children}
      {icon && (
        <svg
          class="ml-1 inline align-[-1px]"
          width="11"
          height="11"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.5"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M7 17 17 7" />
          <path d="M8 7h9v9" />
        </svg>
      )}
    </a>
  )
}

// An explorer link as an icon, for a shortened ID shown beside a copy icon.
export function ExplorerIconLink({ url, testId }: { url: string | null; testId?: string }) {
  if (!url) return null

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={explorerTitle}
      title={explorerTitle}
      data-testid={testId}
      class="flex size-6 shrink-0 items-center justify-center rounded-md text-content-muted transition-colors hover:bg-content/8 hover:text-content"
    >
      <ArrowUpRightIcon size={14} />
    </a>
  )
}
