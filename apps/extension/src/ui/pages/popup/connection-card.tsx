import { Badge, type BadgeTone, Button, groupClass } from '@saffron/ui'
import type { ChainHealthResult } from '../../../messaging/operations'
import { describeEndpointProblem } from '../../format/endpoint-problem'
import { type ConnectionState, connection, refreshConnection } from '../../stores/connection'
import { SettingsSection } from './settings-section'

export function ConnectionCard() {
  const state = connection.value
  const health =
    state.status === 'ready' ? state.health : state.status === 'checking' ? state.previous : null
  const summary = connectionSummary(state.status, health)

  return (
    <SettingsSection
      title="Chain connection"
      aside={<Badge tone={summary.tone}>{summary.label}</Badge>}
    >
      <dl class="grid grid-cols-2 gap-1.5 text-sm">
        <HeightRow name="Esplora" height={health?.esploraHeight ?? null} />
        <HeightRow name="ord" height={health?.ordHeight ?? null} />
      </dl>

      {state.status === 'failed' && <p class="text-xs text-danger">{state.message}</p>}

      {health && health.problems.length > 0 && (
        <ul class="flex flex-col gap-1 text-xs text-warning">
          {health.problems.map((problem) => (
            <li key={problem.kind}>{describeEndpointProblem(problem)}</li>
          ))}
        </ul>
      )}

      <div>
        <Button
          variant="secondary"
          size="small"
          loading={state.status === 'checking'}
          onClick={refreshConnection}
        >
          Check again
        </Button>
      </div>
    </SettingsSection>
  )
}

function HeightRow({ name, height }: { name: string; height: number | null }) {
  return (
    <div class={`flex items-center justify-between gap-2 px-3 py-2 ${groupClass}`}>
      <dt class="text-xs text-content-muted">{name}</dt>
      <dd class="font-semibold tabular-nums">
        {height === null ? '—' : height.toLocaleString('en-US')}
      </dd>
    </div>
  )
}

function connectionSummary(
  status: ConnectionState['status'],
  health: ChainHealthResult | null,
): { label: string; tone: BadgeTone } {
  if (status === 'checking') return { label: 'Checking', tone: 'neutral' }
  if (status === 'failed' || !health) return { label: 'Unavailable', tone: 'danger' }
  if (health.problems.length > 0) return { label: 'Problems', tone: 'warning' }

  return { label: 'Connected', tone: 'success' }
}
