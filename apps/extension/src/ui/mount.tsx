import { type ComponentChild, render } from 'preact'
import { watchTheme } from './stores/theme'

export function mount(app: ComponentChild): void {
  const container = document.getElementById('app')

  if (!container) throw new Error('Missing #app container')

  watchTheme()
  render(app, container)
}
