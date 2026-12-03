import { Fragment } from 'preact'
import { groupClass } from './group-classes'

type ScriptTextProps = {
  script: string // as namedScript writes it, each key as its name
  keyNames: readonly string[]
  testId?: string
}

export type ScriptToken = { text: string; kind: 'key' | 'number' | 'comma' | 'other' }

// The keys stand out, the numbers (thresholds and timelocks) are in the accent colour and the rest
// is dimmed. Each comma gets room after it and a place to break, without changing the text a copy
// takes.
export function ScriptText({ script, keyNames, testId }: ScriptTextProps) {
  return (
    <p
      class={`px-3 py-2.5 font-mono text-xs leading-relaxed break-words text-content-muted ${groupClass}`}
      data-testid={testId}
    >
      {scriptTokens(script, keyNames).map((token, position) => {
        if (token.kind === 'key') {
          return (
            <span key={position} class="font-semibold text-content">
              {token.text}
            </span>
          )
        }

        if (token.kind === 'number') {
          return (
            <span key={position} class="text-accent-strong">
              {token.text}
            </span>
          )
        }

        if (token.kind === 'comma') {
          return (
            <Fragment key={position}>
              <span class="mr-[0.6ch]">,</span>
              <wbr />
            </Fragment>
          )
        }

        return <Fragment key={position}>{token.text}</Fragment>
      })}
    </p>
  )
}

// A key's name is matched whole and never before a bracket or colon, so a name like Key @2 stays
// one token and a key named older or v doesn't light up a fragment or wrapper.
export function scriptTokens(script: string, keyNames: readonly string[]): ScriptToken[] {
  const names = keyNames
    .filter((name) => name !== '')
    .sort((first, second) => second.length - first.length)
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const named = names.length > 0 ? [`(${names.join('|')})(?![A-Za-z0-9_(:])`] : []
  const pattern = new RegExp(
    [...named, '[A-Za-z_][A-Za-z0-9_]*', '\\d+', '[^A-Za-z0-9_]'].join('|'),
    'g',
  )

  return [...script.matchAll(pattern)].map(([text, name]) => ({
    text,
    kind:
      name !== undefined ? 'key' : /^\d+$/.test(text) ? 'number' : text === ',' ? 'comma' : 'other',
  }))
}
