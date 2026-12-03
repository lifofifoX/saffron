import { useId } from 'preact/hooks'
import {
  saffronMarkCenter,
  saffronMarkDiscGradient,
  saffronMarkOffsetY,
  saffronMarkPetalColor,
  saffronMarkPrimaryAngles,
  saffronMarkPrimaryPetal,
  saffronMarkRim,
  saffronMarkSecondaryAngles,
  saffronMarkSecondaryOpacity,
  saffronMarkSecondaryPetal,
  saffronMarkSize,
} from './saffron-mark-paths'

export function SaffronMark({ size = 24 }: { size?: number }) {
  const id = useId()
  const discGradientId = `${id}-disc`
  const rimGradientId = `${id}-rim`

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${saffronMarkSize} ${saffronMarkSize}`}
      aria-hidden="true"
      class="shrink-0"
    >
      <defs>
        <radialGradient
          id={discGradientId}
          cx={saffronMarkDiscGradient.centerX}
          cy={saffronMarkDiscGradient.centerY}
          r={saffronMarkDiscGradient.radius}
        >
          {saffronMarkDiscGradient.stops.map((stop) => (
            <stop key={stop.offset} offset={stop.offset} stop-color={stop.color} />
          ))}
        </radialGradient>
        <linearGradient id={rimGradientId} x1="0" y1="0" x2="0" y2="1">
          {saffronMarkRim.stops.map((stop) => (
            <stop
              key={stop.offset}
              offset={stop.offset}
              stop-color={stop.color}
              stop-opacity={stop.opacity}
            />
          ))}
        </linearGradient>
      </defs>
      <circle
        cx={saffronMarkCenter}
        cy={saffronMarkCenter}
        r={saffronMarkCenter}
        fill={`url(#${discGradientId})`}
      />
      <circle
        cx={saffronMarkCenter}
        cy={saffronMarkCenter}
        r={saffronMarkRim.radius}
        fill="none"
        stroke={`url(#${rimGradientId})`}
        stroke-width={saffronMarkRim.strokeWidth}
      />
      <g transform={`translate(0 ${saffronMarkOffsetY})`} fill={saffronMarkPetalColor}>
        <g opacity={saffronMarkSecondaryOpacity}>
          {saffronMarkSecondaryAngles.map((angle) => (
            <path
              key={angle}
              d={saffronMarkSecondaryPetal}
              transform={`rotate(${angle} ${saffronMarkCenter} ${saffronMarkCenter})`}
            />
          ))}
        </g>
        {saffronMarkPrimaryAngles.map((angle) => (
          <path
            key={angle}
            d={saffronMarkPrimaryPetal}
            transform={`rotate(${angle} ${saffronMarkCenter} ${saffronMarkCenter})`}
          />
        ))}
      </g>
    </svg>
  )
}
