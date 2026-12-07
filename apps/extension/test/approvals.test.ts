import { mayHaveGoneOutMessage, UnknownBroadcastError } from '@saffron/core'
import { ProviderError, providerErrorCodes } from '@saffron/provider'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Browser } from 'wxt/browser'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import {
  type Approval,
  approvalView,
  approvalWindowClosed,
  approve,
  RequestProblem,
  rejectApproval,
  requestApproval,
} from '../src/background/provider/approvals'
import { chainFailure } from '../src/background/provider/site-failures'
import { pausedSiteMessage, sitePauseMilliseconds } from '../src/background/provider/site-pauses'
import { siteProblemOf } from '../src/background/provider/site-problems'
import { createVault, lock, requireSession, unlock } from '../src/background/services/session'
import { ChainReadError } from '../src/background/services/site-sync'
import { siteWindow } from '../src/background/services/site-window'
import { staleError } from '../src/background/services/stale-review'
import { localPortalUrl as portalUrl } from '../src/config/portal'
import { localContactMessage } from '../src/shared/address-book'
import { approvalWindow } from '../src/shared/approval-window'
import { localKeys } from '../src/shared/storage-keys'
import { moveBesideToolbar } from '../src/ui/pages/approve/window-position'

type Deferred = {
  promise: Promise<string>
  resolve: (value: string) => void
  fail: (error: Error) => void
}

function deferred(): Deferred {
  let resolve: (value: string) => void = () => undefined
  let fail: (error: Error) => void = () => undefined
  const promise = new Promise<string>((done, refuse) => {
    resolve = done
    fail = refuse
  })

  return { promise, resolve, fail }
}

const rejectedInSaffron = {
  code: providerErrorCodes.userRejected,
  message: 'The request was rejected in Saffron',
}

let requests: string[]
let site: AbortController

function keyView() {
  return {
    kind: 'miniscript-key' as const,
    origin: 'https://portal.example',
    network: 'regtest' as const,
    seeds: [],
    hasLedger: false,
    proof: null,
    problem: null,
  }
}

function slowRequest(
  action: Deferred,
  origin = 'https://portal.example',
  reasonsFor: Approval<string>['reasonsFor'] = 'any site',
) {
  return requestApproval(
    {
      origin,
      reasonsFor,
      view: async () => keyView(),
      perform: () => action.promise,
    },
    site.signal,
  )
}

// Once its window is open and recorded, as when a user can first act on it: the test's first,
// second… request.
async function waitingRequest(count = 1): Promise<string> {
  await vi.waitFor(() => expect(requests.length).toBe(count))
  await new Promise((resolve) => setTimeout(resolve, 0))

  return requests[count - 1] ?? ''
}

async function failureOf(request: Promise<unknown>) {
  const error = await request.catch((caught: unknown) => caught)

  if (!(error instanceof ProviderError)) throw new Error(`Expected a ProviderError, got ${error}`)

  return { code: error.code, message: error.message }
}

beforeEach(() => {
  fakeBrowser.reset()
  requests = []
  site = new AbortController()
  fakeBrowser.windows.onRemoved.addListener(approvalWindowClosed)

  const create = fakeBrowser.windows.create.bind(fakeBrowser.windows)

  vi.spyOn(fakeBrowser.windows, 'create').mockImplementation(async (data) => {
    requests.push(new URL(data?.url as string).searchParams.get('request') ?? '')

    return create(data)
  })
})

afterEach(async () => {
  site.abort()
  await lock()
  vi.restoreAllMocks()
})

describe('pausing a site', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('pauses a site for a minute from its first request, refusal included', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1_000_000 })

    const first = requestApproval(
      {
        origin: 'https://portal.example',
        reasonsFor: 'any site',
        view: () => Promise.reject(siteProblemOf(new Error(localContactMessage))),
        perform: async () => 'done',
      },
      site.signal,
    )
    const firstId = await waitingRequest()
    const askedAtOnce = first.catch(() => slowRequest(deferred()))

    expect(await approvalView(firstId)).toMatchObject({
      kind: 'refused',
      problem: localContactMessage,
    })
    await rejectApproval(firstId, true)
    expect(await failureOf(first)).toEqual(rejectedInSaffron)

    // vi.waitFor moves the fake clock on as it polls.
    const pausedAt = Date.now()

    expect(await failureOf(askedAtOnce)).toEqual({
      code: providerErrorCodes.userRejected,
      message: pausedSiteMessage,
    })
    expect(requests).toHaveLength(1)

    vi.setSystemTime(pausedAt + sitePauseMilliseconds)

    const later = slowRequest(deferred())

    expect(await approvalView(await waitingRequest(2))).toMatchObject({ kind: 'miniscript-key' })
    site.abort()
    await later.catch(() => undefined)
  })
})

describe("a site's one slot", () => {
  it('stays taken while a check runs, even once the page has left', async () => {
    const reached = Promise.withResolvers<void>()
    const checking = Promise.withResolvers<void>()
    const leaving = new AbortController()
    const first = requestApproval(
      {
        origin: 'https://portal.example',
        reasonsFor: 'any site',
        check: () => {
          reached.resolve()
          return checking.promise
        },
        view: () => Promise.reject(new Error('No window opens')),
        perform: async () => undefined,
      },
      leaving.signal,
    )

    await reached.promise
    leaving.abort()

    expect(await failureOf(slowRequest(deferred()))).toEqual({
      code: providerErrorCodes.requestPending,
      message: expect.stringContaining('still reading'),
    })

    checking.resolve()
    expect(await failureOf(first)).toMatchObject({ code: providerErrorCodes.userRejected })
    expect(requests).toHaveLength(0)
  })

  it("stays free while a view its site hears no reasons of reads, and that site's next view waits for it", async () => {
    const reading = Promise.withResolvers<void>()
    const read = Promise.withResolvers<void>()
    const leaving = new AbortController()
    const first = requestApproval(
      {
        origin: 'https://portal.example',
        reasonsFor: 'trusted portals',
        view: async () => {
          reading.resolve()
          await read.promise

          return keyView()
        },
        perform: async () => 'done',
      },
      leaving.signal,
    )
    const leftView = approvalView(await waitingRequest()).catch(() => undefined)
    let loadedNext = false

    await reading.promise
    leaving.abort()
    expect(await failureOf(first)).toMatchObject({ code: providerErrorCodes.userRejected })

    const next = requestApproval(
      {
        origin: 'https://portal.example',
        reasonsFor: 'trusted portals',
        view: async () => {
          loadedNext = true

          return keyView()
        },
        perform: async () => 'done',
      },
      site.signal,
    )
    const nextId = await waitingRequest(2)
    const nextView = approvalView(nextId)

    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(loadedNext).toBe(false)

    read.resolve()
    await leftView
    expect(await nextView).toMatchObject({ kind: 'miniscript-key' })
    expect(loadedNext).toBe(true)

    await rejectApproval(nextId)
    await next.catch(() => undefined)
  })
})

// A request any page may make, about what else Saffron holds, tells only a trusted portal why.
describe('a refusal', () => {
  it('tells why only to a site that may hear it, whether the user rejects it or closes the window', async () => {
    const problem = 'Saffron holds no such wallet'
    const toldWhy = { code: providerErrorCodes.invalidParams, message: problem }

    for (const [origin, reasonsFor, heard] of [
      ['https://portal.example', 'trusted portals', rejectedInSaffron],
      [portalUrl, 'trusted portals', toldWhy],
      ['https://portal.example', 'any site', toldWhy],
    ] as const) {
      for (const ending of ['reject', 'close'] as const) {
        const answer = requestApproval(
          {
            origin,
            reasonsFor,
            view: () => Promise.reject(new RequestProblem(problem)),
            perform: async () => 'done',
          },
          site.signal,
        )
        const requestId = await waitingRequest(requests.length + 1)

        expect(await approvalView(requestId)).toMatchObject({ kind: 'refused', problem })

        if (ending === 'reject') await rejectApproval(requestId)
        else await fakeBrowser.windows.remove((await fakeBrowser.windows.getAll()).at(-1)?.id ?? -1)

        expect(await failureOf(answer)).toEqual(heard)
      }
    }
  })
})

describe('a view that loads again', () => {
  it('answers a reject meanwhile as the user’s, not as the last load’s problem', async () => {
    const reload = Promise.withResolvers<void>()
    let loads = 0
    const answer = requestApproval(
      {
        origin: 'https://portal.example',
        reasonsFor: 'any site',
        view: async () => {
          loads += 1
          if (loads === 1) throw new RequestProblem('Saffron locked while it read')

          await reload.promise

          return keyView()
        },
        perform: async () => 'done',
      },
      site.signal,
    )
    const requestId = await waitingRequest()

    expect(await approvalView(requestId)).toMatchObject({ kind: 'refused' })

    const reloading = approvalView(requestId)

    await rejectApproval(requestId)
    expect(await failureOf(answer)).toMatchObject({ code: providerErrorCodes.userRejected })

    reload.resolve()
    await reloading
  })

  it('takes the problem only from the latest load, even when an older one ends after it began', async () => {
    const firstLoad = Promise.withResolvers<void>()
    const secondLoad = Promise.withResolvers<void>()
    let loads = 0
    const answer = requestApproval(
      {
        origin: 'https://portal.example',
        reasonsFor: 'any site',
        view: async () => {
          loads += 1
          if (loads > 1) {
            await secondLoad.promise
            return keyView()
          }

          await firstLoad.promise
          throw new RequestProblem('Saffron locked while it read')
        },
        perform: async () => 'done',
      },
      site.signal,
    )
    const requestId = await waitingRequest()
    const older = approvalView(requestId)
    const latest = approvalView(requestId)

    firstLoad.resolve()
    expect(await older).toMatchObject({ kind: 'refused' })

    await rejectApproval(requestId)
    expect(await failureOf(answer)).toMatchObject({ code: providerErrorCodes.userRejected })
    secondLoad.resolve()
    await latest
  })
})

describe('an approval while its action runs', () => {
  it('refuses a reject, and still answers the site', async () => {
    const action = deferred()
    const answer = slowRequest(action)
    const requestId = await waitingRequest()

    await approvalView(requestId)

    const approving = approve(requestId, { walletId: 'seed' })

    await expect(rejectApproval(requestId)).rejects.toThrow('already working')

    // A window unlocked meanwhile loads only once the action is over.
    const viewing = approvalView(requestId)

    action.resolve('done')
    await approving

    expect(await answer).toBe('done')
    await expect(viewing).rejects.toThrow('This request has ended')
  })

  it('tells the site why it failed once the window is gone', async () => {
    const action = deferred()
    const answer = slowRequest(action)
    const requestId = await waitingRequest()
    const approving = approve(requestId, { walletId: 'seed' })

    await fakeBrowser.windows.remove((await fakeBrowser.windows.getAll()).at(-1)?.id ?? -1)
    action.fail(new Error('Saffron is locked'))

    await expect(approving).rejects.toThrow('Saffron is locked')
    expect(await failureOf(answer)).toEqual({
      code: providerErrorCodes.internal,
      message: 'Saffron is locked',
    })
  })

  // The reason quotes the server's answer, which can name a server the user never told the site.
  it("tells the site a read failed in Saffron's own words once the window is gone", async () => {
    const action = deferred()
    const answer = slowRequest(action)
    const requestId = await waitingRequest()
    const approving = approve(requestId, { walletId: 'seed' })

    await fakeBrowser.windows.remove((await fakeBrowser.windows.getAll()).at(-1)?.id ?? -1)
    action.fail(new ChainReadError('HTTP 403: Forbidden by node.example.com'))

    await expect(approving).rejects.toThrow('node.example.com')
    expect(await failureOf(answer)).toEqual(chainFailure)
  })

  it('tells why it failed only to a site that may hear it', async () => {
    for (const [origin, heard] of [
      ['https://portal.example', rejectedInSaffron],
      [portalUrl, { code: providerErrorCodes.internal, message: 'Saffron holds no such wallet' }],
    ] as const) {
      const action = deferred()
      const answer = slowRequest(action, origin, 'trusted portals')
      const requestId = await waitingRequest(requests.length + 1)
      const approving = approve(requestId, { walletId: 'seed' })

      await fakeBrowser.windows.remove((await fakeBrowser.windows.getAll()).at(-1)?.id ?? -1)
      action.fail(new Error('Saffron holds no such wallet'))

      await expect(approving).rejects.toThrow('Saffron holds no such wallet')
      expect(await failureOf(answer)).toEqual(heard)
    }
  })

  it('ends the request and closes the window when the site left and the action failed', async () => {
    const action = deferred()
    const answer = slowRequest(action)
    const requestId = await waitingRequest()
    const approving = approve(requestId, { walletId: 'seed' })

    site.abort()
    action.fail(new Error('Saffron is locked'))

    await expect(approving).rejects.toThrow('Saffron is locked')
    answer.catch(() => undefined)
    await vi.waitFor(async () => expect(await fakeBrowser.windows.getAll()).toHaveLength(1))
    await expect(approvalView(requestId)).rejects.toThrow('no longer waiting')
  })
})

// A site told the user rejected a payment that went out would ask for it again.
describe('an approval whose broadcast may have gone out', () => {
  const message = `${mayHaveGoneOutMessage} Look first.`
  const mayHaveGoneOut = { code: providerErrorCodes.broadcastUnknown, message }

  async function closeWindow(): Promise<void> {
    await fakeBrowser.windows.remove((await fakeBrowser.windows.getAll()).at(-1)?.id ?? -1)
  }

  it('tells every site so, never that the user rejected it, however the request ends', async () => {
    for (const reasonsFor of ['any site', 'trusted portals'] as const) {
      for (const ending of ['closed while running', 'reject', 'close'] as const) {
        const action = deferred()
        const answer = slowRequest(action, 'https://portal.example', reasonsFor)
        const requestId = await waitingRequest(requests.length + 1)
        const approving = approve(requestId, { walletId: 'seed' })

        if (ending === 'closed while running') await closeWindow()

        action.fail(new UnknownBroadcastError(message))
        await expect(approving).rejects.toThrow(message)

        if (ending === 'reject') await rejectApproval(requestId)
        if (ending === 'close') await closeWindow()

        expect(await failureOf(answer)).toEqual(mayHaveGoneOut)
      }
    }
  })

  it('answers what approving again gives, once it goes through', async () => {
    let attempts = 0
    const answer = requestApproval(
      {
        origin: 'https://portal.example',
        reasonsFor: 'any site',
        view: async () => keyView(),
        perform: async () => {
          attempts += 1
          if (attempts === 1) throw new UnknownBroadcastError(message)

          return 'sent'
        },
      },
      site.signal,
    )
    const requestId = await waitingRequest()

    await expect(approve(requestId, { walletId: 'seed' })).rejects.toThrow(message)
    await approve(requestId, { walletId: 'seed' })
    expect(await answer).toBe('sent')
  })

  // Asking the site again, as a stale request's refusal says to, would pay twice.
  it('says so again, and not to ask the site again, when approving again finds it stale', async () => {
    let attempts = 0
    const answer = requestApproval(
      {
        origin: 'https://portal.example',
        reasonsFor: 'any site',
        view: async () => keyView(),
        perform: async () => {
          attempts += 1
          if (attempts === 1) throw new UnknownBroadcastError(message)

          throw staleError('A coin this spends went out in another send meanwhile.', siteWindow)
        },
      },
      site.signal,
    )
    const requestId = await waitingRequest()

    await expect(approve(requestId, { walletId: 'seed' })).rejects.toThrow(message)
    await expect(approve(requestId, { walletId: 'seed' })).rejects.toThrow(message)

    await rejectApproval(requestId)
    expect(await failureOf(answer)).toEqual(mayHaveGoneOut)
  })

  // A send's view loaded again, as after a lock, would build another transaction.
  it('loads a view again as only that, with nothing to approve, and still pauses the site', async () => {
    const action = deferred()
    const answer = slowRequest(action)
    const requestId = await waitingRequest()
    const approving = approve(requestId, { walletId: 'seed' })

    action.fail(new UnknownBroadcastError(message))
    await expect(approving).rejects.toThrow(message)

    expect(await approvalView(requestId)).toMatchObject({ kind: 'refused', problem: message })
    await expect(approve(requestId, { walletId: 'seed' })).rejects.toThrow(message)

    await rejectApproval(requestId, true)
    expect(await failureOf(answer)).toEqual(mayHaveGoneOut)
    expect(await failureOf(slowRequest(deferred()))).toEqual({
      code: providerErrorCodes.userRejected,
      message: pausedSiteMessage,
    })
  })
})

describe('approval window placement', () => {
  const fakeWindow = (fields: Partial<Browser.windows.Window>): Browser.windows.Window => ({
    id: 1,
    type: 'normal',
    focused: true,
    alwaysOnTop: false,
    incognito: false,
    state: 'normal',
    ...fields,
  })

  it('opens directly beside the focused browser toolbar and retries unplaced only on invalid bounds', async () => {
    vi.spyOn(fakeBrowser.windows, 'getLastFocused').mockImplementation((async () =>
      fakeWindow({ left: 100, top: 40, width: 1440, height: 900 })) as never)

    const first = slowRequest(deferred())
    const firstId = await waitingRequest()
    const createMock = vi.mocked(fakeBrowser.windows.create)

    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({
        width: approvalWindow.width,
        height: approvalWindow.height,
        left: 100 + 1440 - approvalWindow.width - approvalWindow.margin,
        top: 40 + approvalWindow.toolbarOffset,
      }),
    )

    await rejectApproval(firstId)
    await first.catch(() => undefined)

    // When Chrome rejects mostly off-screen bounds, retry once without left/top.
    const previousImpl = createMock.getMockImplementation()
    if (!previousImpl) throw new Error('Expected create mock')
    createMock.mockImplementationOnce(async () => {
      throw new Error(
        'Invalid value for bounds. Bounds must be at least 50% within visible screen space.',
      )
    })

    const second = slowRequest(deferred(), 'https://other.example')
    const secondId = await waitingRequest(2)
    const fallbackCall = createMock.mock.calls.at(-1)?.[0]

    expect(fallbackCall).not.toHaveProperty('left')
    expect(fallbackCall).not.toHaveProperty('top')

    await rejectApproval(secondId)
    await second.catch(() => undefined)

    // A popup that extends past a short browser frame opens unplaced so it stays on that display.
    vi.spyOn(fakeBrowser.windows, 'getLastFocused').mockImplementation((async () =>
      fakeWindow({ left: 0, top: 384, width: 1366, height: 384 })) as never)
    const third = slowRequest(deferred(), 'https://short.example')
    const thirdId = await waitingRequest(3)
    const unplacedCall = createMock.mock.calls.at(-1)?.[0]

    expect(unplacedCall).not.toHaveProperty('left')
    expect(unplacedCall).not.toHaveProperty('top')

    await rejectApproval(thirdId)
    await third.catch(() => undefined)
  })

  it('skips moving when already at the target position and clamps when overhanging the screen', async () => {
    vi.stubGlobal('screen', { availLeft: 0, availTop: 0, availWidth: 1920, availHeight: 1080 })
    vi.stubGlobal('window', {
      outerWidth: approvalWindow.width,
      outerHeight: approvalWindow.height,
    })

    try {
      const update = vi
        .spyOn(fakeBrowser.windows, 'update')
        .mockImplementation((async () => fakeWindow({ id: 2 })) as never)

      vi.spyOn(fakeBrowser.windows, 'getCurrent').mockImplementation((async () =>
        fakeWindow({
          id: 2,
          type: 'popup',
          left: 1144,
          top: 120,
          width: approvalWindow.width,
          height: approvalWindow.height,
        })) as never)
      vi.spyOn(fakeBrowser.windows, 'getLastFocused').mockImplementation((async () =>
        fakeWindow({ focused: false, left: 100, top: 40, width: 1440, height: 900 })) as never)

      await moveBesideToolbar()
      expect(update).not.toHaveBeenCalled()

      // Overhanging the right edge of the display clamps onto screen.availWidth.
      vi.spyOn(fakeBrowser.windows, 'getLastFocused').mockImplementation((async () =>
        fakeWindow({ focused: false, left: 1000, top: 40, width: 1200, height: 900 })) as never)

      await moveBesideToolbar()
      expect(update).toHaveBeenCalledWith(2, {
        left: 1920 - approvalWindow.width,
        top: 120,
      })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('preloading the first view beside openWindow', () => {
  const password = 'correct horse battery staple'

  it('starts view loading before window creation finishes, passes hint, reuses once, and blocks approve until requested', async () => {
    await createVault(password)

    const createGate = Promise.withResolvers<void>()
    const createMock = vi.mocked(fakeBrowser.windows.create)
    const previousCreate = createMock.getMockImplementation()
    if (!previousCreate) throw new Error('Expected create mock')
    const openedUrls: URL[] = []
    let viewCalls = 0
    const viewStarted = Promise.withResolvers<void>()

    createMock.mockImplementationOnce(async (...args) => {
      const url = new URL(args[0]?.url as string)
      openedUrls.push(url)
      await createGate.promise
      return previousCreate(...args)
    })

    const answer = requestApproval(
      {
        origin: 'https://market.example',
        reasonsFor: 'any site',
        viewKind: 'market-package',
        viewHint: () => 'listing',
        view: async () => {
          viewCalls += 1
          viewStarted.resolve()
          return keyView()
        },
        perform: async () => 'signed',
      },
      site.signal,
    )

    await viewStarted.promise
    expect(viewCalls).toBe(1)

    createGate.resolve()
    const requestId = await waitingRequest()

    expect(openedUrls[0]?.searchParams.get('kind')).toBe('market-package')
    expect(openedUrls[0]?.searchParams.get('hint')).toBe('listing')

    // Never allow approving before the window has actually requested the prefetched view.
    await expect(approve(requestId, { walletId: 'seed' })).rejects.toThrow(
      'Saffron is still loading this request',
    )

    expect(await approvalView(requestId)).toMatchObject({ kind: 'miniscript-key' })
    expect(viewCalls).toBe(1)

    await approve(requestId, { walletId: 'seed' })
    expect(await answer).toBe('signed')
  })

  it('keeps rejecting before approvalView as a user rejection even when prefetch refused', async () => {
    await createVault(password)

    const prefetched = Promise.withResolvers<void>()
    const answer = requestApproval(
      {
        origin: 'https://market.example',
        reasonsFor: 'any site',
        view: async () => {
          prefetched.resolve()
          throw new RequestProblem('Internal refusal reason')
        },
        perform: async () => 'done',
      },
      site.signal,
    )
    const requestId = await waitingRequest()

    await prefetched.promise
    await rejectApproval(requestId)
    expect(await failureOf(answer)).toEqual(rejectedInSaffron)
  })

  it('discards a prefetched view after lock and unlock and loads a fresh one', async () => {
    await createVault(password)

    let viewCalls = 0
    const firstDone = Promise.withResolvers<void>()
    const answer = requestApproval(
      {
        origin: 'https://market.example',
        reasonsFor: 'any site',
        view: async () => {
          viewCalls += 1
          firstDone.resolve()
          return { ...keyView(), origin: `https://load-${viewCalls}.example` }
        },
        perform: async () => 'done',
      },
      site.signal,
    )
    const requestId = await waitingRequest()

    await firstDone.promise
    await lock()
    await unlock(password)

    expect(await approvalView(requestId)).toMatchObject({ origin: 'https://load-2.example' })
    expect(viewCalls).toBe(2)

    await rejectApproval(requestId)
    await answer.catch(() => undefined)
  })

  it('keeps an older locked-prefetch view check ahead of a newer view so approve signs the displayed plan', async () => {
    await createVault(password)

    let viewCalls = 0
    let activePlan = ''
    const firstDone = Promise.withResolvers<void>()
    const answer = requestApproval(
      {
        origin: 'https://market.example',
        reasonsFor: 'any site',
        view: async () => {
          viewCalls += 1
          activePlan = `plan-${viewCalls}`
          firstDone.resolve()
          return { ...keyView(), origin: `https://plan-${viewCalls}.example` }
        },
        perform: async () => activePlan,
      },
      site.signal,
    )
    const requestId = await waitingRequest()

    await firstDone.promise
    await lock()
    await unlock(password)

    const sessionGate = Promise.withResolvers<void>()
    const sessionReadStarted = Promise.withResolvers<void>()
    const originalGet = fakeBrowser.storage.session.get.bind(fakeBrowser.storage.session)
    const getSpy = vi
      .spyOn(fakeBrowser.storage.session, 'get')
      .mockImplementationOnce(async (keys) => {
        sessionReadStarted.resolve()
        await sessionGate.promise
        return originalGet(keys as never)
      })

    try {
      const older = approvalView(requestId)
      await sessionReadStarted.promise
      const newer = approvalView(requestId)

      sessionGate.resolve()
      const [olderView, newerView] = await Promise.all([older, newer])

      expect(olderView.origin).toBe('https://plan-2.example')
      expect(newerView.origin).toBe('https://plan-3.example')
      await approve(requestId, { walletId: 'seed' })
      expect(await answer).toBe('plan-3')
    } finally {
      getSpy.mockRestore()
    }
  })

  it('opens the window and returns generic rejection to an untrusted site when vault parsing fails before preload', async () => {
    await createVault(password)
    await fakeBrowser.storage.local.set({ [localKeys.vault]: 'damaged' })

    const answer = requestApproval(
      {
        origin: 'https://untrusted.example',
        reasonsFor: 'trusted portals',
        view: async () => {
          await requireSession()
          return keyView()
        },
        perform: async () => 'done',
      },
      site.signal,
    )
    const requestId = await waitingRequest()

    await expect(approvalView(requestId)).rejects.toThrow('The stored vault is damaged')
    await rejectApproval(requestId)
    expect(await failureOf(answer)).toEqual(rejectedInSaffron)
  })
})
