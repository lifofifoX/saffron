import type { HashLock } from '@saffron/miniscript'
import { SecretFields, secretsOf } from '@saffron/ui'
import type { JSX } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'

export type Secrets = {
  preimages: string[]
  complete: boolean
  fields: JSX.Element | null
}

// The chosen path's secrets, emptied whenever the path changes to another. A form that asks for
// the path again, as Send does on the way back from choosing coins, has none for a moment and then
// the same one, with what was typed for it.
export function useSecrets(path: { pathIndex: number; hashes: HashLock[] } | null): Secrets {
  const [values, setValues] = useState<string[]>([])
  const typedFor = useRef<number | null>(null)
  const hashes = path?.hashes ?? []
  const preimages = secretsOf(hashes, values)
  const pathIndex = path?.pathIndex ?? null

  useEffect(() => {
    if (pathIndex === null) return
    if (typedFor.current !== null && typedFor.current !== pathIndex) setValues([])

    typedFor.current = pathIndex
  }, [pathIndex])

  return {
    preimages,
    complete: preimages.every((preimage) => preimage !== ''),
    fields: <SecretFields hashes={hashes} values={values} onChange={setValues} />,
  }
}
