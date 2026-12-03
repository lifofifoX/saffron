export function confirmationsLabel(count: number): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? 'confirmation' : 'confirmations'}`
}
