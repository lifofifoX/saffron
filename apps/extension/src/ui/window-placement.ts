export function windowPlacement(): string {
  return [window.screenX, window.screenY, window.outerWidth, window.outerHeight].join(' ')
}
