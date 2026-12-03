import '../../sandbox/inscription.css'
import { watchContent } from '../../sandbox/render-inscription'

const root = document.getElementById('content')

if (!root) throw new Error('Missing #content container')

const asked = new URLSearchParams(location.search)

document.documentElement.dataset.theme = asked.get('theme') ?? 'dark'
document.documentElement.dataset.palette = asked.get('palette') ?? 'mulberry'
watchContent(window, root)
