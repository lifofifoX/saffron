export type DownloadFile = { fileName: string; contents: string | Uint8Array<ArrayBuffer> }

// Chrome reads the blob after the click returns, so the URL is revoked a turn later.
export function downloadFile(file: DownloadFile, type: string): void {
  const url = URL.createObjectURL(new Blob([file.contents], { type }))
  const link = document.createElement('a')

  link.href = url
  link.download = file.fileName
  link.click()
  setTimeout(() => URL.revokeObjectURL(url))
}
