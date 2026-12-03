// A wallet's script type by its descriptor's top: tr( or wsh(.
export type ScriptContext = 'tr' | 'wsh'

export const scriptTypeNames: Record<ScriptContext, string> = {
  tr: 'Taproot',
  wsh: 'SegWit v0',
}
