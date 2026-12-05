import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { extensionPath } from './fixtures'

const pageScripts = /<script[^>]*\ssrc="([^"]+)"/g
const pageStyles = /<link[^>]*\srel="stylesheet"[^>]*\shref="([^"]+)"/g
const pagePreloads = /<link[^>]*\srel="modulepreload"[^>]*\shref="([^"]+)"/g
const staticImports = /\b(?:import|export)(?:[^"'`()]*?from)?\s*["']([^"']+)["']/g
const dynamicImports = /\bimport\(\s*["'`]([^"'`]+)["'`]\s*\)/g

// The bytes of stylesheet a built page loads directly.
export function startingStyleBytes(pageFile: string): number {
  const html = readFileSync(join(extensionPath, pageFile), 'utf8')
  const styles = [...html.matchAll(pageStyles)].map(([, source = '']) =>
    join(extensionPath, source),
  )

  if (styles.length === 0) throw new Error(`${pageFile} names no stylesheet`)

  return styles.reduce((total, file) => total + Buffer.byteLength(readFileSync(file, 'utf8')), 0)
}

// The scripts given and every script they import by name, which load together. What a script
// imports with `import()` loads later.
function loadedTogether(scripts: readonly string[]): Set<string> {
  const waiting = [...scripts]
  const found = new Set<string>()

  while (waiting.length > 0) {
    const file = waiting.pop()

    if (!file || found.has(file)) continue

    found.add(file)

    for (const [, specifier = ''] of readFileSync(file, 'utf8').matchAll(staticImports)) {
      waiting.push(resolve(dirname(file), specifier))
    }
  }

  return found
}

function firstScripts(pageFile: string, html: string): string[] {
  const scripts = [...html.matchAll(pageScripts)].map(([, source = '']) =>
    join(extensionPath, source),
  )

  if (scripts.length === 0) throw new Error(`${pageFile} names no script`)

  return scripts
}

// The bytes of script a built page loads before any of it runs: the scripts its HTML names, and
// every script those import by name.
export function startingScriptBytes(pageFile: string): number {
  const html = readFileSync(join(extensionPath, pageFile), 'utf8')
  const scripts = loadedTogether(firstScripts(pageFile, html))

  return [...scripts].reduce(
    (total, file) => total + Buffer.byteLength(readFileSync(file, 'utf8')),
    0,
  )
}

// The scripts a built page's app loads with, which are what its first script imports with
// `import()` and every script those import by name, that neither load with the first script nor
// are named by the page for Chrome to fetch beside it.
export function appScriptsLeftToFetch(pageFile: string): string[] {
  const html = readFileSync(join(extensionPath, pageFile), 'utf8')
  const named = new Set(
    [...html.matchAll(pagePreloads)].map(([, source = '']) => join(extensionPath, source)),
  )
  const first = firstScripts(pageFile, html)
  const withFirst = loadedTogether(first)
  const imported = first.flatMap((file) =>
    [...readFileSync(file, 'utf8').matchAll(dynamicImports)].map(([, specifier = '']) =>
      resolve(dirname(file), specifier),
    ),
  )

  if (imported.length === 0) throw new Error(`${pageFile} imports no app`)

  return [...loadedTogether(imported)].filter((file) => !named.has(file) && !withFirst.has(file))
}
