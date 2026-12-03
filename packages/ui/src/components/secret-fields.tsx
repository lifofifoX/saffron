import { describeHashLock } from '../format/spend-conditions'
import { TextInput } from './text-input'

type SecretFieldsProps = {
  hashes: Parameters<typeof describeHashLock>[0][]
  values: string[]
  onChange: (values: string[]) => void
}

// One field for each hash lock a spend opens, in the path's order.
export function SecretFields({ hashes, values, onChange }: SecretFieldsProps) {
  if (hashes.length === 0) return null

  function change(position: number, value: string) {
    onChange(hashes.map((_, other) => (other === position ? value : (values[other] ?? ''))))
  }

  return (
    <fieldset class="flex flex-col gap-3">
      <legend class="mb-1.5 text-xs font-medium text-content-muted">Secrets</legend>
      {hashes.map((lock, position) => (
        <TextInput
          key={`${lock.kind}:${lock.digest}`}
          label={`Secret for ${describeHashLock(lock)}`}
          type="secret"
          value={values[position] ?? ''}
          monospace
          placeholder="64 hex characters"
          onValueChange={(value) => change(position, value)}
        />
      ))}
      <p class="text-xs text-content-muted">
        Broadcasting the transaction reveals {hashes.length === 1 ? 'this secret' : 'these secrets'}{' '}
        to everyone.
      </p>
    </fieldset>
  )
}

// The secrets as typed, trimmed, one for each hash lock.
export function secretsOf(hashes: unknown[], values: string[]): string[] {
  return hashes.map((_, position) => (values[position] ?? '').trim())
}
