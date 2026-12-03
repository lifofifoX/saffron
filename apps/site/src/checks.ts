export function present<Value>(value: Value | null | undefined, name: string): Value {
  if (value === null || value === undefined) throw new Error(`Missing ${name}`)

  return value
}

export function oneOf<const Options extends readonly string[]>(
  options: Options,
  value: string,
): Options[number] {
  const found = options.find((option) => option === value)

  if (found === undefined) throw new Error(`Unknown choice: ${value}`)

  return found
}
