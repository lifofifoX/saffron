import { type ButtonSize, type ButtonVariant, buttonClasses } from '@saffron/ui'
import type { ComponentChildren } from 'preact'
import { navigate } from '../navigation'

type LinkProps = {
  href: string
  class?: string
  current?: boolean
  label?: string | undefined
  onNavigate?: () => void
  children: ComponentChildren
}

// A link within the portal opens its page in place. One opened in a new tab loads there.
export function Link({ href, class: classes, current, label, onNavigate, children }: LinkProps) {
  function follow(event: MouseEvent) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return
    }

    event.preventDefault()
    onNavigate?.()
    navigate(href)
  }

  return (
    <a
      href={href}
      class={classes}
      aria-current={current ? 'page' : undefined}
      aria-label={label}
      onClick={follow}
    >
      {children}
    </a>
  )
}

type LinkButtonProps = {
  href: string
  variant?: ButtonVariant
  size?: ButtonSize
  children: ComponentChildren
}

export function LinkButton({ href, variant, size, children }: LinkButtonProps) {
  return (
    <Link href={href} class={buttonClasses(variant, size)}>
      {children}
    </Link>
  )
}
