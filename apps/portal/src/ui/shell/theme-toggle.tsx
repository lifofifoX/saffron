import { MoonIcon, SunIcon } from '@saffron/ui'
import { portalTheme, togglePortalTheme } from '../theme'

export function ThemeToggle() {
  const light = portalTheme.value === 'light'
  const label = light ? 'Switch to dark theme' : 'Switch to light theme'

  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={togglePortalTheme}
      class="flex size-8 shrink-0 items-center justify-center rounded-control border border-line text-content-muted transition-colors hover:border-edge-strong hover:text-content active:bg-content/8"
    >
      {light ? <MoonIcon size={14} /> : <SunIcon size={14} />}
    </button>
  )
}
