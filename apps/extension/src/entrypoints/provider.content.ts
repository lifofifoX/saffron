import { defineContentScript } from 'wxt/utils/define-content-script'
import { providerMatches } from '../config/provider'
import { installProvider } from '../provider/page-provider'

export default defineContentScript({
  matches: providerMatches,
  world: 'MAIN',
  runAt: 'document_start',
  main: installProvider,
})
