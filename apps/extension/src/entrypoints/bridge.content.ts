import { defineContentScript } from 'wxt/utils/define-content-script'
import { providerMatches } from '../config/provider'
import { startBridge } from '../provider/bridge'

export default defineContentScript({
  matches: providerMatches,
  runAt: 'document_start',
  main: startBridge,
})
