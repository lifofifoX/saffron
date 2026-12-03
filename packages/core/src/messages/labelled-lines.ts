// The value of a `Label: value` line, as the sign-in and member texts write them.
export function labelledValue(line: string | undefined, label: string): string | null {
  const prefix = `${label}: `

  return line?.startsWith(prefix) ? line.slice(prefix.length) : null
}
