import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { extensionPath } from './fixtures'

const pageScripts = /<script[^>]*\ssrc="([^"]+)"/g
const pageStyles = /<link[^>]*\srel="stylesheet"[^>]*\shref="([^"]+)"/g
const staticImports = /\b(?:import|export)(?:[^"'`()]*?from)?\s*["']([^"']+)["']/g

// The bytes of stylesheet a built page loads directly.
export function startingStyleBytes(pageFile: string): number {
  const html = readFileSync(join(extensionPath, pageFile), 'utf8')
  const styles = [...html.matchAll(pageStyles)].map(([, source = '']) =>
    join(extensionPath, source),
  )

  if (styles.length === 0) throw new Error(`${pageFile} names no stylesheet`)

  return styles.reduce((total, file) => total + Buffer.byteLength(readFileSync(file, 'utf8')), 0)
}

// The bytes of script a built page loads before any of it runs: the scripts its HTML names, and
// every script those import by name. What a script imports with `import()` loads later.
export function startingScriptBytes(pageFile: string): number {
  const html = readFileSync(join(extensionPath, pageFile), 'utf8')
  const waiting = [...html.matchAll(pageScripts)].map(([, source = '']) =>
    join(extensionPath, source),
  )
  const sizes = new Map<string, number>()

  while (waiting.length > 0) {
    const file = waiting.pop()

    if (!file || sizes.has(file)) continue

    const script = readFileSync(file, 'utf8')

    sizes.set(file, Buffer.byteLength(script))

    for (const [, specifier = ''] of script.matchAll(staticImports)) {
      waiting.push(resolve(dirname(file), specifier))
    }
  }

  if (sizes.size === 0) throw new Error(`${pageFile} names no script`)

  return [...sizes.values()].reduce((total, size) => total + size, 0)
}
