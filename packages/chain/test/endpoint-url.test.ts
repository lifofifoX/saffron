import { describe, expect, it } from 'vitest'
import { parseEndpointUrl } from '../src'

describe('endpoint URLs', () => {
  it('keeps the origin and path without a trailing slash', () => {
    expect(parseEndpointUrl(' https://mempool.example.com/api/ ')).toBe(
      'https://mempool.example.com/api',
    )
    expect(parseEndpointUrl('https://ord.example.com')).toBe('https://ord.example.com')
    expect(parseEndpointUrl('https://ord.example.com:8443/')).toBe('https://ord.example.com:8443')
  })

  it('accepts plain http only for a server on your own network', () => {
    for (const url of [
      'http://localhost:3002',
      'http://127.0.0.1:8080',
      'http://[::1]:8080',
      'http://umbrel.local:3006/api',
      'http://192.168.1.20:3002',
      'http://10.0.0.5',
      'http://172.20.0.2:8080',
    ]) {
      expect(parseEndpointUrl(url)).toBe(url)
    }

    for (const url of [
      'http://ord.example.com',
      'http://172.32.0.1',
      'http://10.example.com',
      'http://8.8.8.8',
    ]) {
      expect(() => parseEndpointUrl(url)).toThrow('Use https')
    }
  })

  it('refuses anything that is not a plain web address', () => {
    expect(() => parseEndpointUrl('ord.example.com')).toThrow('Enter a full URL')
    expect(() => parseEndpointUrl('')).toThrow('Enter a full URL')
    expect(() => parseEndpointUrl('ftp://ord.example.com')).toThrow('Use an https URL')
    expect(() => parseEndpointUrl('https://user:secret@ord.example.com')).toThrow('Leave out')
    expect(() => parseEndpointUrl('https://ord.example.com/?key=1')).toThrow('Leave out')
    expect(() => parseEndpointUrl('https://ord.example.com/#top')).toThrow('Leave out')
  })

  // /\/+$/ took about 4 seconds over this run of slashes.
  it('reads a path holding a long run of slashes without stalling', () => {
    const url = `https://mempool.example.com${'/'.repeat(100_000)}api`
    const started = performance.now()

    expect(parseEndpointUrl(url)).toBe(url)
    expect(performance.now() - started).toBeLessThan(500)
  })
})
