import { afterEach, describe, expect, it, vi } from 'vitest'
import { downloadFile } from '../src'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('downloadFile', () => {
  it('saves the contents under the file name, and frees the URL only after the click', () => {
    const link = { href: '', download: '', click: vi.fn() }
    const blobs: Blob[] = []
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)

    vi.useFakeTimers({ toFake: ['setTimeout'] })
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      blobs.push(blob as Blob)
      return 'blob:backup'
    })
    vi.stubGlobal('document', { createElement: () => link })

    downloadFile({ fileName: 'saffron-backup.txt', contents: 'QklQMTM4' }, 'text/plain')

    expect(link).toMatchObject({ href: 'blob:backup', download: 'saffron-backup.txt' })
    expect(link.click).toHaveBeenCalledTimes(1)
    expect(blobs[0]?.type).toBe('text/plain')
    expect(revoke).not.toHaveBeenCalled()

    vi.runAllTimers()

    expect(revoke).toHaveBeenCalledWith('blob:backup')
  })
})
