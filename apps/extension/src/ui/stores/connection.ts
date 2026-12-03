import { signal } from '@preact/signals'
import { endpointsFor } from '../../config/network'
import { sendOperation } from '../../messaging/client'
import type { ChainHealthResult } from '../../messaging/operations'
import { appState, errorMessage } from './app'

export type ConnectionState =
  | { status: 'checking'; previous: ChainHealthResult | null }
  | { status: 'ready'; health: ChainHealthResult; servers: string | null }
  | { status: 'failed'; message: string }

export const connection = signal<ConnectionState>({ status: 'checking', previous: null })

// While it checks again, the card keeps the last answer only for the same network and servers.
export async function refreshConnection(): Promise<void> {
  const current = connection.value
  const servers = checkedServers()

  connection.value = {
    status: 'checking',
    previous: current.status === 'ready' && current.servers === servers ? current.health : null,
  }

  try {
    connection.value = {
      status: 'ready',
      health: await sendOperation('chain.health', null),
      servers,
    }
  } catch (error) {
    connection.value = { status: 'failed', message: errorMessage(error) }
  }
}

function checkedServers(): string | null {
  const settings = appState.value?.settings

  if (!settings) return null

  const { esploraUrl, ordUrl } = endpointsFor(settings, settings.network)

  return `${settings.network} ${esploraUrl} ${ordUrl}`
}
