// A crocus seen from above, in a 64-unit square: three wide petals over three narrow ones in deep
// plum ink, detached around an open core, on a burnished gold disc with a top-lit minted rim. The
// popup's mark, the portal's mark and the extension icons share it.
export const saffronMarkSize = 64
export const saffronMarkCenter = 32
export const saffronMarkOffsetY = 0.8

export const saffronMarkPrimaryPetal =
  'M 32 27.2 C 26.6 22.8 26.2 14.4 32 8.0 C 37.8 14.4 37.4 22.8 32 27.2 Z'
export const saffronMarkSecondaryPetal =
  'M 32 27.8 C 28.2 24.0 28.0 17.8 32 12.6 C 36.0 17.8 35.8 24.0 32 27.8 Z'
export const saffronMarkPrimaryAngles = [0, 120, 240] as const
export const saffronMarkSecondaryAngles = [60, 180, 300] as const
export const saffronMarkSecondaryOpacity = 0.56
export const saffronMarkPetalColor = '#251729'

export const saffronMarkDiscGradient = {
  centerX: '32%',
  centerY: '18%',
  radius: '88%',
  stops: [
    { offset: '0%', color: '#f0cf8e' },
    { offset: '55%', color: '#c99346' },
    { offset: '100%', color: '#986624' },
  ],
} as const

export const saffronMarkRim = {
  radius: 30.9,
  strokeWidth: 2.2,
  stops: [
    { offset: '0%', color: '#fff5dc', opacity: 0.74 },
    { offset: '100%', color: '#6e4514', opacity: 0.43 },
  ],
} as const
