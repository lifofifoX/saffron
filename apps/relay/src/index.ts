import { backupNetworkOfPath, withSecurityHeaders } from '@saffron/chain'
import { accountResponse } from './accounts'
import { backupResponse } from './backups'
import type { Env } from './env'
import { accountRouteOf, walletIdOfPath } from './protocol'

export { Account } from './account'
export { BackupTag } from './backup-tag'
export { WalletEvents } from './wallet-events'

export default {
  async fetch(request, env): Promise<Response> {
    const path = new URL(request.url).pathname
    const walletId = walletIdOfPath(path)
    const accountRoute = accountRouteOf(path)
    const backupNetwork = backupNetworkOfPath(path)

    if (accountRoute) return accountResponse(request, env, accountRoute)
    if (backupNetwork) return backupResponse(request, env, backupNetwork)
    if (!walletId || request.method !== 'GET') {
      return withSecurityHeaders(new Response('Not found', { status: 404 }))
    }

    if (request.headers.get('Upgrade') !== 'websocket') {
      return withSecurityHeaders(new Response('Connect with a WebSocket', { status: 426 }))
    }

    return env.WALLETS.getByName(walletId).fetch(request)
  },
} satisfies ExportedHandler<Env>
