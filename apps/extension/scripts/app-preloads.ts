import type { Plugin } from 'vite'

type BundleItem = { type: 'chunk'; imports: string[]; dynamicImports: string[] } | { type: 'asset' }

export type Bundle = Record<string, BundleItem>

// The scripts a page's app loads with: what its first script imports with `import()`, and every
// script those import by name, less the ones the first script imports by name itself, which the
// page already names.
export function appScripts(firstScript: string, bundle: Bundle): string[] {
  const first = bundle[firstScript]

  if (first?.type !== 'chunk') return []

  const named = importedByName([firstScript], bundle)

  return importedByName(first.dynamicImports, bundle).filter((file) => !named.includes(file))
}

function importedByName(scripts: readonly string[], bundle: Bundle): string[] {
  const found: string[] = []
  const waiting = [...scripts]

  while (waiting.length > 0) {
    const file = waiting.shift() as string
    const chunk = bundle[file]

    if (found.includes(file) || chunk?.type !== 'chunk') continue

    found.push(file)
    waiting.push(...chunk.imports)
  }

  return found
}

// A wallet page's first script asks for the app state and then imports the app. Naming the app's
// scripts in the page has Chrome fetch them beside the first script, not once it has run.
export function appPreloadPlugin(): Plugin {
  return {
    name: 'saffron-preload-app',
    transformIndexHtml: {
      order: 'post',
      handler(_html, { bundle, chunk }) {
        if (!bundle || !chunk) return

        return appScripts(chunk.fileName, bundle).map((file) => ({
          tag: 'link',
          attrs: { rel: 'modulepreload', crossorigin: true, href: `/${file}` },
          injectTo: 'head',
        }))
      },
    },
  }
}
