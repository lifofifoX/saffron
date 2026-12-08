// Leave the service worker available for other wallet requests during lengthy key derivations.
const derivationSliceMilliseconds = 16

export function derivationPause(): () => Promise<void> | undefined {
  let started = performance.now()
  return () => {
    if (performance.now() - started < derivationSliceMilliseconds) return
    return new Promise<void>((resolve) => {
      setTimeout(() => {
        started = performance.now()
        resolve()
      }, 0)
    })
  }
}
