import { globSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const apps = resolve(import.meta.dirname, '../..')
const wranglerDefaultInspectorPort = 9229

// Every command the apps' package scripts and shell scripts hold, by the file and script it is in.
function commands(): Record<string, string> {
  const held: Record<string, string> = {}

  for (const file of globSync(['*/package.json', '*/scripts/*.sh'], { cwd: apps })) {
    const text = readFileSync(join(apps, file), 'utf8')

    if (file.endsWith('.sh')) {
      held[file] = text
      continue
    }

    for (const [name, script] of Object.entries<string>(JSON.parse(text).scripts ?? {})) {
      held[`${file} ${name}`] = script
    }
  }

  return held
}

// The inspector port of each command that starts a local wrangler server: the one it names, else
// wrangler's default.
function inspectorPorts(): Record<string, number> {
  const ports: Record<string, number> = {}

  for (const [where, command] of Object.entries(commands())) {
    if (!/\bwrangler dev\b/.test(command)) continue

    const named = /--inspector-port[ =](\d+)/.exec(command)?.[1]

    ports[where] = named ? Number(named) : wranglerDefaultInspectorPort
  }

  return ports
}

describe('the local wrangler servers', () => {
  // A server that names an inspector port stops when another holds it, and one that names none
  // moves from wrangler's default to the next free port, which a server that starts later may
  // name. So while the site's preview took the default too, a test run's servers couldn't start
  // beside it.
  it('each have an inspector port of their own', () => {
    const ports = inspectorPorts()
    const taken = Object.values(ports)
    const shared = Object.entries(ports).filter(
      ([, port]) => taken.indexOf(port) !== taken.lastIndexOf(port),
    )

    expect(Object.keys(ports)).toContain('site/package.json preview')
    expect(shared).toEqual([])
  })
})
