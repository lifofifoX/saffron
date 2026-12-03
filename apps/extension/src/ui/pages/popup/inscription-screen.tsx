import {
  Badge,
  Button,
  describeCoinOpening,
  describeOpeningEstimate,
  formatSats,
  Notice,
} from '@saffron/ui'
import type { ComponentChildren } from 'preact'
import { useState } from 'preact/hooks'
import { inscriptionGoneMessage } from '../../../shared/missing-inscription'
import { shortOutpoint } from '../../../shared/outpoint'
import { InscriptionMedia } from '../../components/inscription-media'
import { Screen } from '../../components/screen'
import { SyncErrorCard } from '../../components/sync-error-card'
import { shortenAddress } from '../../format/address'
import { inscriptionLabel } from '../../format/inscriptions'
import { errorMessage, snapshot, syncError } from '../../stores/app'
import { currentScreen, navigate, navigateFrom } from '../../stores/navigation'
import { elsewhereMessage } from './home/refresh-notice'
import { ordinalsPreset } from './send/ordinals-preset'
import { WrongLaneNotice } from './wrong-lane-notice'

export function InscriptionScreen({ inscriptionId }: { inscriptionId: string }) {
  const [refreshing, setRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState<string | null>(null)
  const inscription = snapshot.value?.inscriptions.find((item) => item.id === inscriptionId)
  const coin = snapshot.value?.utxos.find((utxo) => utxo.outpoint === inscription?.outpoint)
  const opensIn = coin?.opensIn
  const refreshState = snapshot.value?.refresh ?? null
  const refreshPath = refreshState?.pathIndex ?? null

  if (syncError.value) {
    return (
      <Screen title="Inscription" walletHeader="full">
        <SyncErrorCard />
      </Screen>
    )
  }

  if (!inscription) {
    return (
      <Screen title="Inscription" walletHeader="full">
        <Notice tone="info">{inscriptionGoneMessage}</Notice>
      </Screen>
    )
  }

  async function refresh(pathIndex: number, inscriptionId: string) {
    const origin = currentScreen.value

    setRefreshing(true)
    setRefreshError(null)

    try {
      navigateFrom(origin, {
        name: 'send-inscription',
        inscriptionId,
        preset: await ordinalsPreset(pathIndex),
      })
    } catch (caught) {
      setRefreshError(errorMessage(caught))
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <Screen
      title={inscriptionLabel(inscription)}
      walletHeader="full"
      footer={
        <Button
          fullWidth
          onClick={() => navigate({ name: 'send-inscription', inscriptionId: inscription.id })}
        >
          Send inscription
        </Button>
      }
    >
      <InscriptionMedia inscription={inscription} variant="full" />
      <div class="flex gap-1.5">
        {inscription.protected ? (
          <Badge tone="success">Protected</Badge>
        ) : (
          <Badge tone="warning">On a payment address</Badge>
        )}
        {inscription.contentType && (
          <Badge title={inscription.contentType}>{inscription.contentType}</Badge>
        )}
      </div>
      <dl class="flex flex-col gap-2 text-sm">
        <Detail label="ID">
          <span class="font-mono text-xs break-all">{inscription.id}</span>
        </Detail>
        <Detail label="Postage">{formatSats(BigInt(inscription.postage))} SATS</Detail>
        <Detail label="Address">
          <span class="font-mono text-xs" title={inscription.address}>
            {shortenAddress(inscription.address)}
          </span>
        </Detail>
        <Detail label="Output">
          <span class="font-mono text-xs" title={inscription.outpoint}>
            {shortOutpoint(inscription.outpoint)}
          </span>
        </Detail>
      </dl>
      {opensIn && coin?.openingDue && (
        <section aria-label="Timelock" class="flex flex-col gap-2">
          <Notice tone="warning">
            <p>
              {describeCoinOpening(opensIn, snapshot.value?.tipHeight)} Sending the inscription to
              your protected address starts the wait again.
              {refreshState && refreshPath === null && ` ${elsewhereMessage(refreshState)}`}
            </p>
            {describeOpeningEstimate(opensIn) && (
              <p class="mt-0.5 text-content-muted">{describeOpeningEstimate(opensIn)}</p>
            )}
          </Notice>
          {refreshPath !== null && (
            <Button
              size="small"
              variant="secondary"
              loading={refreshing}
              onClick={() => refresh(refreshPath, inscription.id)}
            >
              Refresh
            </Button>
          )}
          {refreshError && <Notice>{refreshError}</Notice>}
        </section>
      )}
      {coin && <WrongLaneNotice coin={coin} inscriptionId={inscription.id} />}
    </Screen>
  )
}

function Detail({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <div class="flex flex-col gap-0.5">
      <dt class="text-xs font-medium text-content-muted">{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}
