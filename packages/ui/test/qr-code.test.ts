import encodeQR from 'qr'
import { describe, expect, it } from 'vitest'
import { qrPath } from '../src/components/qr-code'

function drawnModules(size: number, path: string): boolean[][] {
  const modules = Array.from({ length: size }, () => new Array<boolean>(size).fill(false))

  for (const [, x = '0', y = '0', run = '0'] of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    modules[Number(y)]?.fill(true, Number(x), Number(x) + Number(run))
  }

  return modules
}

describe('QrCode', () => {
  it('draws every module of an address, inside a four-module quiet zone', () => {
    const value = 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr'
    const expected = encodeQR(value, 'raw', { ecc: 'medium', border: 4 })
    const { size, path } = qrPath(value)

    expect(size).toBe(expected.length)
    expect(drawnModules(size, path)).toEqual(expected)
    expect(expected.slice(0, 4).flat().some(Boolean)).toBe(false)
  })
})
