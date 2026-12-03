import { Button } from '@saffron/ui'

type ErrorCardProps = {
  label: string // what failed, for a screen reader
  title: string
  message: string
  testId: string
  retrying: boolean
  onRetry: () => void
}

// What failed and why, with the one thing to do about it.
export function ErrorCard({ label, title, message, testId, retrying, onRetry }: ErrorCardProps) {
  return (
    <section
      role="alert"
      aria-label={label}
      class="flex flex-col gap-3 rounded-group border border-danger/30 bg-danger/10 p-4"
    >
      <h2 class="text-sm font-semibold text-danger">{title}</h2>
      <p class="text-xs leading-relaxed text-danger" data-testid={testId}>
        {message}
      </p>
      <Button variant="secondary" size="small" loading={retrying} onClick={onRetry}>
        Try again
      </Button>
    </section>
  )
}
