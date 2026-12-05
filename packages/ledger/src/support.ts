export function canUseLedger(): boolean {
  return 'hid' in navigator
}
