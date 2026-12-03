// Where the wallet opens: the toolbar popup or Chrome's side panel.
export const surfaces = ['popup', 'side-panel'] as const

export type Surface = (typeof surfaces)[number]
