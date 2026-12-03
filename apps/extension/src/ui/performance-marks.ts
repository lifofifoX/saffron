export function markOnce(name: 'saffron:first-render' | 'saffron:balance-rendered'): void {
  if (performance.getEntriesByName(name).length > 0) return

  performance.mark(name)
}
