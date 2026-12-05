import { useEffect, useMemo, useState } from 'preact/hooks'
import type { SetupEvent } from '../events/wallet-events'
import {
  type BuiltWallet,
  buildWallet,
  type CompiledWallet,
  compileOnce,
  namedWallet,
  type SetupCompile,
} from '../setup/wallet-setup'
import { errorMessage } from './error-message'

export type WalletBuild =
  | { kind: 'waiting' } // a slot has no key yet
  | { kind: 'building' }
  | { kind: 'built'; wallet: BuiltWallet }
  | { kind: 'failed'; message: string }

type Compile =
  | { kind: 'waiting' }
  | { kind: 'building' }
  | { kind: 'built'; wallet: CompiledWallet }
  | { kind: 'failed'; message: string }

// Every member builds the wallet on their own copy of the events once each slot has a key. A key's
// new name changes only what the wallet is called by, so it builds nothing again. compiled: these
// keys' compile, null while a slot has none, for the check against the list's copy to share. It is
// made anew for each retry, since a compile that failed stays failed.
export function useBuiltWallet(
  setup: SetupEvent,
  keys: string[] | null,
  names: readonly string[],
): { build: WalletBuild; retry: () => void; compiled: SetupCompile | null } {
  const [compile, setCompile] = useState<Compile>({ kind: 'waiting' })
  const [attempt, setAttempt] = useState(0)
  const keyList = keys?.join('\n') ?? null
  const nameList = names.join('\n')
  const compiled = useMemo(
    () => (keyList === null ? null : compileOnce(setup, keyList.split('\n'))),
    [setup, keyList, attempt],
  )

  useEffect(() => {
    if (!compiled) {
      setCompile({ kind: 'waiting' })
      return
    }

    let current = true

    setCompile({ kind: 'building' })
    buildWallet(setup, compiled).then(
      (wallet) => {
        if (current) setCompile({ kind: 'built', wallet })
      },
      (caught: unknown) => {
        if (current) setCompile({ kind: 'failed', message: errorMessage(caught) })
      },
    )

    return () => {
      current = false
    }
  }, [setup, compiled])

  const build = useMemo<WalletBuild>(() => {
    if (compile.kind !== 'built') return compile
    if (keyList === null) return { kind: 'waiting' }

    return {
      kind: 'built',
      wallet: namedWallet(compile.wallet, setup, keyList.split('\n'), nameList.split('\n')),
    }
  }, [compile, setup, keyList, nameList])

  return { build, retry: () => setAttempt((count) => count + 1), compiled }
}
