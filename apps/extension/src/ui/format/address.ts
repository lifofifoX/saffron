const headLength = 8
const tailLength = 6

export function shortenAddress(address: string): string {
  if (address.length <= headLength + tailLength + 1) return address

  return `${address.slice(0, headLength)}…${address.slice(-tailLength)}`
}
