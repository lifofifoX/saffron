import { describe, expect, it } from 'vitest'
import { appScripts, type Bundle } from '../scripts/app-preloads'

function script(imports: string[] = [], dynamicImports: string[] = []): Bundle[string] {
  return { type: 'chunk', imports, dynamicImports }
}

describe("the scripts a page's app loads with", () => {
  it('are what its first script imports with import(), and every script those import by name', () => {
    const bundle: Bundle = {
      'chunks/popup.js': script([], ['chunks/app.js']),
      'chunks/app.js': script(['chunks/popup-app.js', 'chunks/preact.js']),
      'chunks/popup-app.js': script(['chunks/preact.js', 'chunks/home.js']),
      'chunks/preact.js': script(),
      'chunks/home.js': script(),
    }

    expect(appScripts('chunks/popup.js', bundle)).toEqual([
      'chunks/app.js',
      'chunks/popup-app.js',
      'chunks/preact.js',
      'chunks/home.js',
    ])
  })

  it('leave out what the first script imports by name, which the page names already', () => {
    const bundle: Bundle = {
      'chunks/popup.js': script(['chunks/early-state.js'], ['chunks/app.js']),
      'chunks/early-state.js': script(['chunks/browser.js']),
      'chunks/browser.js': script(),
      'chunks/app.js': script(['chunks/browser.js', 'chunks/popup-app.js']),
      'chunks/popup-app.js': script(),
    }

    expect(appScripts('chunks/popup.js', bundle)).toEqual(['chunks/app.js', 'chunks/popup-app.js'])
  })

  it('leave out the screens the app itself imports with import(), which load when shown', () => {
    const bundle: Bundle = {
      'chunks/popup.js': script([], ['chunks/app.js']),
      'chunks/app.js': script([], ['chunks/send-screen.js']),
      'chunks/send-screen.js': script(),
    }

    expect(appScripts('chunks/popup.js', bundle)).toEqual(['chunks/app.js'])
  })

  it('leave out styles and other files that are no script', () => {
    const bundle: Bundle = {
      'chunks/popup.js': script([], ['chunks/app.js']),
      'chunks/app.js': script(['assets/app.css']),
      'assets/app.css': { type: 'asset' },
    }

    expect(appScripts('chunks/popup.js', bundle)).toEqual(['chunks/app.js'])
  })

  it('are none for a page whose script imports nothing with import()', () => {
    const bundle: Bundle = {
      'chunks/inscription.js': script(['chunks/frame.js']),
      'chunks/frame.js': script(),
    }

    expect(appScripts('chunks/inscription.js', bundle)).toEqual([])
  })
})
