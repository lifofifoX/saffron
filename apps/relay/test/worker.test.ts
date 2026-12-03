import { resolve } from 'node:path'
import { backupIndexPath } from '@saffron/chain'
import { describe, expect, it } from 'vitest'
import { unstable_readConfig } from 'wrangler'
import { relayPaths } from '../src/paths'
import { accountPath, eventsPath } from '../src/protocol'

describe('the Worker', () => {
  const config = unstable_readConfig({
    config: resolve(import.meta.dirname, '../wrangler.jsonc'),
  })

  it('runs the relay first on every path it answers, and serves the portal on the rest', () => {
    const answered = [
      eventsPath('wallet'),
      accountPath('account', 'wallets'),
      backupIndexPath('mainnet'),
    ]

    expect(config.assets?.run_worker_first).toEqual(relayPaths.map((path) => `${path}*`))
    expect(config.assets?.not_found_handling).toBe('single-page-application')
    expect(answered.every((path) => relayPaths.some((prefix) => path.startsWith(prefix)))).toBe(
      true,
    )
  })

  // A first deploy would replay a list of migrations from its first step, through classes the
  // Worker no longer exports.
  it('declares each class it binds with SQLite storage, and keeps no list of migrations', () => {
    const declared = Object.entries(config.exports).flatMap(([name, entry]) =>
      'storage' in entry && entry.storage === 'sqlite' ? [name] : [],
    )
    const bound = config.durable_objects.bindings.map(
      (binding: { class_name: string }) => binding.class_name,
    )

    expect(declared.sort()).toEqual(bound.sort())
    expect(config.migrations).toEqual([])
  })

  // URLs carry account IDs, wallet IDs and backup lookup tags.
  it('keeps no record of each request', () => {
    expect(config.observability?.logs?.invocation_logs).toBe(false)
  })
})
