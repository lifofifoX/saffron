// Characters compared at each end of an address's data, past the prefix its type shares with
// every address of that type (bc1q, bc1p, 3, 1…).
const matchedCharacters = 3
const segwitPattern = /^(bc|tb|bcrt)1./i

// Address poisoning pays a victim from an address made to match the ends of one they use, so
// they copy it from their history by mistake. Two different addresses whose ends match like that
// are no accident: a random pair matches about once in a billion. Length isn't compared: one type
// has addresses of several (bc1q of 42 characters or 62, a legacy 1… of 34 or a few fewer), and a
// shortened address shows only its ends.
export function isLookalike(address: string, other: string): boolean {
  if (address === other) return false

  const prefix = typePrefix(address)

  if (prefix !== typePrefix(other)) return false

  return (
    address.slice(prefix.length, prefix.length + matchedCharacters) ===
      other.slice(prefix.length, prefix.length + matchedCharacters) &&
    address.slice(-matchedCharacters) === other.slice(-matchedCharacters)
  )
}

function typePrefix(address: string): string {
  const segwit = segwitPattern.exec(address)

  return segwit ? segwit[0].toLowerCase() : address.slice(0, 1)
}
