import tailwindcss from '@tailwindcss/vite'
import { testDappPort } from './test-dapp-port.ts'

// The test dApp: a page that calls every common method of window.saffron, for Playwright and for
// trying Saffron by hand. Run it with pnpm --filter @saffron/extension dapp.
export default {
  root: import.meta.dirname,
  plugins: [tailwindcss()],
  server: { host: 'localhost', port: testDappPort, strictPort: true },
}
