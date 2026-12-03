// A body of size bytes, made only as it is read, that records how much was made and whether the
// reader cancelled the rest.
export function streamedBody(size: number, chunkSize = 1024 * 1024) {
  const reads = { bytes: 0, cancelled: false }
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (reads.bytes >= size) {
        controller.close()
        return
      }

      const chunk = new Uint8Array(Math.min(chunkSize, size - reads.bytes)).fill(0x61)

      reads.bytes += chunk.length
      controller.enqueue(chunk)
    },
    cancel() {
      reads.cancelled = true
    },
  })

  return { body, reads }
}
