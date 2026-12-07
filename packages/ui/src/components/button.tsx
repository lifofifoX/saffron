import type { ButtonHTMLAttributes, ComponentChildren } from 'preact'
import { Spinner } from './spinner'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'replied'
export type ButtonSize = 'small' | 'medium'

type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'size'> & {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
  fullWidth?: boolean
  children: ComponentChildren
}

// A button marked aria-disabled looks off but keeps its place in the tab order. The primary one is
// the only filled thing on a screen, one flat tone of the accent. Waiting or off it stays saffron,
// a wash of it with its label in the colour text takes on that wash, so it never reads as the quiet
// button beside it, which is an outline with no fill. For the moment after it has acted, as a copy
// button that says Copied, it is the same wash with a ring in its label's colour (`replied`),
// which no button is at rest or off.
const variantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-accent text-accent-content transition-[background-color,color,filter,scale] duration-200 ease-out motion-reduce:transition-none not-disabled:not-aria-disabled:hover:brightness-106 not-disabled:not-aria-disabled:active:brightness-95 disabled:bg-accent-soft disabled:text-accent-soft-content aria-disabled:bg-accent-soft aria-disabled:text-accent-soft-content',
  replied:
    'bg-accent-soft text-accent-soft-content ring-1 ring-current/60 ring-inset transition-[scale]',
  secondary:
    'border border-edge-strong text-content transition not-disabled:not-aria-disabled:hover:border-content-faint not-disabled:not-aria-disabled:active:bg-content/8 disabled:opacity-50 aria-disabled:opacity-50',
  ghost:
    'text-content transition not-disabled:not-aria-disabled:hover:bg-content/8 not-disabled:not-aria-disabled:active:bg-content/12 disabled:opacity-50 aria-disabled:opacity-50',
  danger:
    'bg-danger text-danger-content transition not-disabled:not-aria-disabled:hover:opacity-90 not-disabled:not-aria-disabled:active:opacity-80 disabled:opacity-50 aria-disabled:opacity-50',
}

const sizeClasses: Record<ButtonSize, string> = {
  small: 'h-8 px-3 text-xs',
  medium: 'h-10 px-4 text-sm',
}

// One look for every button, and for a link drawn as one.
export function buttonClasses(
  variant: ButtonVariant = 'primary',
  size: ButtonSize = 'medium',
  fullWidth = false,
): string {
  return [
    'inline-flex items-center justify-center gap-2 rounded-full font-semibold whitespace-nowrap',
    'motion-safe:not-disabled:not-aria-disabled:active:scale-[0.97]',
    'disabled:cursor-not-allowed aria-disabled:cursor-not-allowed',
    variantClasses[variant],
    sizeClasses[size],
    fullWidth ? 'w-full' : '',
  ].join(' ')
}

export function Button({
  variant = 'primary',
  size = 'medium',
  loading = false,
  fullWidth = false,
  disabled,
  type = 'button',
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading}
      class={buttonClasses(variant, size, fullWidth)}
    >
      {loading && <Spinner />}
      {children}
    </button>
  )
}
