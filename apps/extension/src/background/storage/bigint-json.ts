const bigintTag = '$bigint'

export function encodeBigintJson(value: unknown): string {
  return JSON.stringify(value, (_key, item) =>
    typeof item === 'bigint' ? { [bigintTag]: item.toString() } : item,
  )
}

export function decodeBigintJson<Value>(encoded: string): Value {
  return JSON.parse(encoded, (_key, item) => {
    if (typeof item !== 'object' || item === null) return item
    if (typeof item[bigintTag] !== 'string') return item

    return BigInt(item[bigintTag])
  }) as Value
}
