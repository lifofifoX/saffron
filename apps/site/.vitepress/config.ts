import { defineConfig } from 'vitepress'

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
  base: '/docs/',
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
})
