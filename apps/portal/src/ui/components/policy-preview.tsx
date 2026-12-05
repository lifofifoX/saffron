import type { ChainTip } from '@saffron/core'
import type { CompileRequest, MiniscriptNetwork } from '@saffron/miniscript'
import { Button, SpendPathList } from '@saffron/ui'
import { useEffect, useState } from 'preact/hooks'
import { EngineUnavailableError } from '../../engine/engine-client'
import { type PolicyPreview as Preview, previewPolicy } from '../../setup/policy-preview'
import { errorMessage } from '../error-message'
import { SignerKeyword } from './keywords'

type PreviewRequest = {
  text: string
  context: CompileRequest['context']
  network: MiniscriptNetwork
  labels?: string[] // the slots' names, when the setup gives them
  immediate?: boolean
}

// A preview fails when the engine refuses the policy, which is its answer about that policy, or
// when the engine itself failed (engineFailed), which says nothing of it.
type FailedPreview = { kind: 'failed'; message: string; engineFailed: boolean }

export type ShownPreview = { kind: 'ready'; preview: Preview } | FailedPreview

// What is shown, and whether it is of what was asked last: the one before stays in sight while
// the next compiles, so the page doesn't jump at every key. retry asks again for the same policy.
export type PolicyPreviewState = {
  shown: ShownPreview | null
  current: boolean
  retry: () => void
}

const typingPause = 300

// Compiles a pause after the text last changed; null asks for nothing, and shows nothing.
export function usePolicyPreview(request: PreviewRequest | null): PolicyPreviewState {
  const [answered, setAnswered] = useState<{ asked: string; shown: ShownPreview } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const asked = request
    ? [request.text, request.context, request.network, ...(request.labels ?? [])].join('\n')
    : null

  useEffect(() => {
    if (!request || asked === null) return

    let current = true
    const run = () => {
      previewPolicy(request.text, request.context, request.network, request.labels).then(
        (preview) => {
          if (current) setAnswered({ asked, shown: { kind: 'ready', preview } })
        },
        (caught: unknown) => {
          if (current) setAnswered({ asked, shown: failedPreviewOf(caught) })
        },
      )
    }

    if (answered === null || request.immediate) {
      run()
      return () => {
        current = false
      }
    }

    const timer = setTimeout(run, typingPause)

    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [asked, attempt])

  const retry = () => {
    setAnswered(null)
    setAttempt(attempt + 1)
  }

  if (asked === null) return { shown: null, current: false, retry }

  return { shown: answered?.shown ?? null, current: answered?.asked === asked, retry }
}

function failedPreviewOf(caught: unknown): FailedPreview {
  return {
    kind: 'failed',
    message: errorMessage(caught),
    engineFailed: caught instanceof EngineUnavailableError,
  }
}

// The new wallet's keys and who can spend, as the creator types.
export function PolicyPreview({
  shown,
  tip,
  onRetry,
}: {
  shown: ShownPreview | null
  tip: ChainTip | null
  onRetry: () => void
}) {
  if (!shown) return null

  if (shown.kind === 'failed') return <PolicyProblem problem={shown} onRetry={onRetry} />

  return (
    <div class="flex flex-col gap-4" data-testid="policy-preview">
      <div class="flex flex-col gap-2">
        <h3 class="text-xs font-medium text-content-muted">Keys</h3>
        <ul class="flex flex-wrap gap-1.5">
          {shown.preview.keys.map((key) => (
            <li key={key}>
              <SignerKeyword name={key} />
            </li>
          ))}
        </ul>
      </div>
      <SpendPathList paths={shown.preview.paths} labelOf={shown.preview.labelOf} tip={tip} />
    </div>
  )
}

// Why a policy shows no preview. Only a change to the policy asks again, so when the engine
// failed, which no change answers, the member asks again themselves.
export function PolicyProblem({
  problem,
  onRetry,
}: {
  problem: FailedPreview
  onRetry: () => void
}) {
  return (
    <div class="flex flex-wrap items-center gap-3">
      <p class="text-sm text-danger" data-testid="policy-problem">
        {problem.message}
      </p>
      {problem.engineFailed && (
        <Button variant="secondary" size="small" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  )
}
