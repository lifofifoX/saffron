import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from '@playwright/test'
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
} from '../../../packages/ui/src/components/saffron-mark-paths.ts'

// WXT adds public/icon/<size>.png to the manifest.
const sizes = [16, 32, 48, 128]
const lockedSizes = [16, 32]
const iconDirectory = resolve(import.meta.dirname, '../public/icon')
const lockedIconDirectory = resolve(import.meta.dirname, '../public/icon-locked')

function rotatedPetals(path: string, angles: readonly number[]): string {
  return angles
    .map(
      (angle) =>
        `<path d="${path}" transform="rotate(${angle} ${saffronMarkCenter} ${saffronMarkCenter})"/>`,
    )
    .join('')
}

function iconMarkup(size: number): string {
  const discStops = saffronMarkDiscGradient.stops
    .map((stop) => `<stop offset="${stop.offset}" stop-color="${stop.color}"/>`)
    .join('')
  const rimStops = saffronMarkRim.stops
    .map(
      (stop) =>
        `<stop offset="${stop.offset}" stop-color="${stop.color}" stop-opacity="${stop.opacity}"/>`,
    )
    .join('')

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${saffronMarkSize} ${saffronMarkSize}">
    <defs>
      <radialGradient id="disc" cx="${saffronMarkDiscGradient.centerX}" cy="${saffronMarkDiscGradient.centerY}" r="${saffronMarkDiscGradient.radius}">${discStops}</radialGradient>
      <linearGradient id="rim" x1="0" y1="0" x2="0" y2="1">${rimStops}</linearGradient>
    </defs>
    <circle cx="${saffronMarkCenter}" cy="${saffronMarkCenter}" r="${saffronMarkCenter}" fill="url(#disc)"/>
    <circle cx="${saffronMarkCenter}" cy="${saffronMarkCenter}" r="${saffronMarkRim.radius}" fill="none" stroke="url(#rim)" stroke-width="${saffronMarkRim.strokeWidth}"/>
    <g transform="translate(0 ${saffronMarkOffsetY})" fill="${saffronMarkPetalColor}">
      <g opacity="${saffronMarkSecondaryOpacity}">${rotatedPetals(saffronMarkSecondaryPetal, saffronMarkSecondaryAngles)}</g>
      ${rotatedPetals(saffronMarkPrimaryPetal, saffronMarkPrimaryAngles)}
    </g>
  </svg>`
}

mkdirSync(iconDirectory, { recursive: true })
mkdirSync(lockedIconDirectory, { recursive: true })

const browser = await chromium.launch({ channel: 'chromium' })
const page = await browser.newPage()

for (const size of sizes) {
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(`<body style="margin:0">${iconMarkup(size)}</body>`)
  await page.screenshot({ path: resolve(iconDirectory, `${size}.png`), omitBackground: true })

  if (lockedSizes.includes(size)) {
    await page.setContent(
      `<body style="margin:0;filter:grayscale(1);opacity:0.5">${iconMarkup(size)}</body>`,
    )
    await page.screenshot({
      path: resolve(lockedIconDirectory, `${size}.png`),
      omitBackground: true,
    })
  }
}

await browser.close()
