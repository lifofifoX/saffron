import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { defineConfig } from 'vitepress'

const base = '/docs/'
const repositoryDocs = 'https://github.com/lifofifoX/saffron/blob/main/docs/'

// The docs saffron.money publishes, in the sidebar's order. Every other file under docs/ stays
// out of the build.
const publishedPages = [
  { file: 'index', text: 'Overview', link: '/' },
  { file: 'developers', text: 'Building a dApp', link: '/developers' },
  { file: 'provider-api', text: 'Provider API', link: '/provider-api' },
  { file: 'self-hosting', text: 'Running your own portal', link: '/self-hosting' },
  { file: 'recover', text: 'Recovering with Bitcoin Core', link: '/recover' },
]

const publishedFiles = publishedPages.map((page) => page.file)
const markdownLink = /^([\w-]+)\.md(#.*)?$/

function linkToRepository(href: string): string {
  const [, file] = markdownLink.exec(href) ?? []

  if (!file || publishedFiles.includes(file)) return href

  return repositoryDocs + href
}

export default defineConfig({
  title: 'Saffron docs',
  description: 'Docs for Saffron, a Bitcoin wallet built for miniscript and inscriptions.',
  lang: 'en',
  base,
  srcDir: '../../docs',
  srcExclude: ['*/**', `!(${publishedFiles.join('|')}).md`],
  outDir: 'dist/docs',
  cacheDir: '.cache',
  cleanUrls: true,
  appearance: 'force-dark',
  head: [['link', { rel: 'icon', href: '/assets/saffron.png' }]],
  markdown: {
    config(markdown) {
      // A link to a doc that isn't published goes to the file in the repository.
      markdown.core.ruler.push('unpublished-links', (state) => {
        for (const token of state.tokens) {
          for (const child of token.children ?? []) {
            const href = child.type === 'link_open' ? child.attrGet('href') : null

            if (href) child.attrSet('href', linkToRepository(href))
          }
        }
      })
    },
  },
  themeConfig: {
    nav: [
      { text: 'saffron.money', link: 'https://saffron.money' },
      { text: 'Portal', link: 'https://portal.saffron.money' },
    ],
    sidebar: publishedPages.map(({ text, link }) => ({ text, link })),
    outline: [2, 3],
    search: { provider: 'local' },
  },
  // VitePress names every file under assets/ by its contents, so a browser keeps each without
  // asking again. The Worker's _headers rules go by path and it answers a path with no file with
  // the 404 page, so one rule for the folder would keep that page too, at the address of a file
  // another build wrote. Each file gets a rule of its own instead, after the homepage's rules, at
  // the path the Worker serves it from, which has every part percent-encoded: the search index's
  // name starts with @. The build stops when the homepage's rules aren't there to add to.
  async buildEnd({ outDir }) {
    const headersFile = join(outDir, '../_headers')
    const homepageRules = await readFile(headersFile, 'utf8')
    const written = await readdir(join(outDir, 'assets'), { recursive: true, withFileTypes: true })
    const rules = written
      .filter((entry) => entry.isFile())
      .map((entry) => relative(outDir, join(entry.parentPath, entry.name)))
      .sort()
      .map((file) => `${base}${file.split(sep).map(encodeURIComponent).join('/')}`)
      .map((path) => `${path}\n  Cache-Control: public, max-age=31536000, immutable\n`)

    await writeFile(headersFile, `${homepageRules.trimEnd()}\n${rules.join('')}`)
  },
})
