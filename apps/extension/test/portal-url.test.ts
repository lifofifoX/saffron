import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  canTrustPortal,
  defaultPortalOf,
  hostedPortalUrl,
  isInviteLink,
  isOwnPortal,
  localPortalUrl,
  ownPortalUrl,
  portalsOf,
  samePortal,
} from '../src/config/portal'

const portalUrl = localPortalUrl

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("Saffron's own portal", () => {
  it.each(['development', 'regtest', 'test'])(
    'is the local portal at either loopback name in a %s build',
    (mode) => {
      vi.stubEnv('MODE', mode)

      expect(ownPortalUrl()).toBe('http://127.0.0.1:5174')
      expect(isOwnPortal('http://127.0.0.1:5174')).toBe(true)
      expect(isOwnPortal('http://localhost:5174')).toBe(true)
      expect(isOwnPortal('http://localhost:5175')).toBe(false)
      expect(isOwnPortal(hostedPortalUrl)).toBe(false)
      expect(samePortal(portalUrl, 'http://localhost:5174')).toBe(true)
      expect(samePortal('https://a.example', 'https://b.example')).toBe(false)
      expect(portalsOf(['https://a.example'])).toEqual([portalUrl, 'https://a.example'])
      expect(defaultPortalOf(null)).toBe(portalUrl)
    },
  )

  it('is the hosted portal alone in a release build', () => {
    vi.stubEnv('MODE', 'production')

    expect(ownPortalUrl()).toBe('https://portal.saffron.money')
    expect(isOwnPortal('https://portal.saffron.money')).toBe(true)
    expect(isOwnPortal('http://127.0.0.1:5174')).toBe(false)
    expect(isOwnPortal('http://localhost:5174')).toBe(false)
    expect(samePortal('http://127.0.0.1:5174', 'http://localhost:5174')).toBe(false)
    expect(portalsOf(['https://a.example'])).toEqual([hostedPortalUrl, 'https://a.example'])
    expect(defaultPortalOf(null)).toBe(hostedPortalUrl)
    expect(defaultPortalOf('https://a.example')).toBe('https://a.example')
  })

  it("isn't named in a build mode Saffron doesn't know", () => {
    vi.stubEnv('MODE', 'staging')

    expect(() => ownPortalUrl()).toThrow('Unknown build mode "staging"')
    expect(() => isOwnPortal(hostedPortalUrl)).toThrow('Unknown build mode "staging"')
  })
})

describe('a portal Saffron can trust', () => {
  it('is any https site, and a loopback one in a development build', () => {
    expect(canTrustPortal('https://portal.example.com')).toBe(true)
    expect(canTrustPortal('http://127.0.0.1:8788')).toBe(true)
    expect(canTrustPortal('http://localhost:8788')).toBe(true)
    expect(canTrustPortal('http://[::1]:8788')).toBe(false)
    expect(canTrustPortal('http://portal.example.com')).toBe(false)
    expect(canTrustPortal('https://portal.example.com/path')).toBe(false)
    expect(canTrustPortal('null')).toBe(false)
  })

  it("is only Saffron's own or an https site in a release build", () => {
    vi.stubEnv('MODE', 'production')

    expect(canTrustPortal('http://127.0.0.1:8788')).toBe(false)
    expect(canTrustPortal(localPortalUrl)).toBe(false)
    expect(canTrustPortal('http://localhost:5174')).toBe(false)
    expect(canTrustPortal(hostedPortalUrl)).toBe(true)
    expect(canTrustPortal('https://portal.example.com')).toBe(true)
  })

  it("won't judge a local one in a build mode Saffron doesn't know", () => {
    vi.stubEnv('MODE', 'staging')

    expect(() => canTrustPortal('http://127.0.0.1:8788')).toThrow('Unknown build mode "staging"')
  })
})

describe('isInviteLink', () => {
  it("takes a miniscript wallet's invite link at a portal Saffron can trust", () => {
    expect(isInviteLink(`${portalUrl}/#secret`)).toBe(true)
    expect(isInviteLink('http://localhost:5174/#secret')).toBe(true)
    expect(isInviteLink('https://portal.example.com/#secret')).toBe(true)
    expect(isInviteLink(`${portalUrl}/`)).toBe(false)
    expect(isInviteLink(`${portalUrl}/#`)).toBe(false)
    expect(isInviteLink('http://portal.example.com/#secret')).toBe(false)
    expect(isInviteLink('http://127.0.0.1:5174.example/#secret')).toBe(false)
    expect(isInviteLink('javascript:alert(1)#secret')).toBe(false)
    expect(isInviteLink(`${portalUrl}/#${'a'.repeat(2048)}`)).toBe(false)
    expect(isInviteLink(`blob:${portalUrl}/uuid#secret`)).toBe(false)
  })

  it('takes one at the hosted portal and none at the local one in a release build', () => {
    vi.stubEnv('MODE', 'production')

    expect(isInviteLink(`${hostedPortalUrl}/#secret`)).toBe(true)
    expect(isInviteLink(`${localPortalUrl}/#secret`)).toBe(false)
    expect(isInviteLink('http://localhost:5174/#secret')).toBe(false)
  })
})
