import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { repositoryRoot } from './domain-packages'

const library = join(repositoryRoot, 'infra/regtest/scripts/lib.sh')
const directory = mkdtempSync(join(tmpdir(), 'saffron-regtest-scripts-'))

afterAll(() => rmSync(directory, { recursive: true, force: true }))

// What runs the commands as a regtest script does, with the scripts' helpers loaded.
function script(commands: string): string[] {
  return ['-c', `source "$0"\n${commands}`, library]
}

function run(commands: string): string {
  return execFileSync('bash', script(commands), { encoding: 'utf8', stdio: 'pipe' })
}

// Several test runs use the one regtest stack at a time, each through these scripts.
describe('the regtest scripts', () => {
  it('stop waiting for an indexer once it is at or past the height bitcoind had', () => {
    const waitWithOrdAt = (height: number) =>
      run(`
        bitcoind_height() { echo 100; }
        ord_height() { echo ${height}; }
        SYNC_TIMEOUT_SECONDS=0
        wait_for_sync ord
      `)

    expect(() => waitWithOrdAt(100)).not.toThrow()
    // Another run's blocks took ord past the height.
    expect(() => waitWithOrdAt(113)).not.toThrow()
    expect(() => waitWithOrdAt(99)).toThrow('timed out waiting for ord to reach height 100 (at 99)')
  })

  it("take turns with ord's wallet, which a script holds until it ends", async () => {
    const take = `
      ORD_WALLET_LOCK="${join(directory, 'ord-wallet.lock')}"
      ORD_WALLET_TIMEOUT_SECONDS=1
      lock_ord_wallet
    `

    // A script that the holder runs shares its turn.
    expect(() => run(`${take}\nbash -c 'source "$0"\n${take}' "$0"`)).not.toThrow()

    const holder = spawn('bash', script(`${take}\necho held\nread`), {
      stdio: ['pipe', 'pipe', 'inherit'],
    })

    await once(holder.stdout, 'data')
    expect(() => run(take)).toThrow('timed out waiting for the ord wallet')

    const ended = once(holder, 'close')

    holder.kill('SIGKILL')
    await ended
    expect(() => run(take)).not.toThrow()
  })
})
