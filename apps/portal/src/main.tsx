import './styles.css'
import { render } from 'preact'
import { followOtherTabs } from './account/session'
import { App } from './ui/app'
import { startRouting } from './ui/navigation'
import { initPortalTheme } from './ui/theme'

const container = document.getElementById('app')

if (!container) throw new Error('Missing #app container')

initPortalTheme()
startRouting()
followOtherTabs()
render(<App />, container)
