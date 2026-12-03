import { describe, expect, it } from 'vitest'
import { describeWalletPolicy, policyWithoutScriptType, type SpendConditions } from '../src'

type Options = Parameters<typeof describeWalletPolicy>[0]
type Asked = Omit<Options, 'cosigns' | 'heldKeys'> & Partial<Pick<Options, 'heldKeys'>>

// As a seed reads it that signs with cosigners wherever it can't spend alone, and holds the first
// key of the wallet unless the test says which.
function summaryOf(asked: Asked): string {
  return describeWalletPolicy({ heldKeys: [0], ...asked, cosigns: true })
}

describe('describeWalletPolicy', () => {
  it('summarizes cosigned multisig wallets', () => {
    expect(
      summaryOf({
        context: 'tr',
        soloPaths: [],
        paths: [
          { signers: [{ threshold: 2, keys: [0, 1, 2] }], older: null, after: null, hashLocks: 0 },
        ],
      }),
    ).toBe('2-of-3 · Taproot · Cosigned')
  })

  it('summarizes decaying multisig wallets', () => {
    expect(
      summaryOf({
        context: 'wsh',
        soloPaths: [],
        paths: [
          { signers: [{ threshold: 3, keys: [0, 1, 2] }], older: null, after: null, hashLocks: 0 },
          {
            signers: [{ threshold: 2, keys: [0, 1, 2] }],
            older: 52_560,
            after: null,
            hashLocks: 0,
          },
        ],
      }),
    ).toBe('3-of-3 decaying · SegWit v0 · Cosigned')
  })

  // The paths come in the order the policy wrote them, so the later one may be listed first.
  it('summarizes a decaying multisig the same way in either order of its paths', () => {
    const both = { signers: [{ threshold: 2, keys: [0, 1] }], older: null, after: null }
    const either = { signers: [{ threshold: 1, keys: [0, 1] }], older: 144, after: null }
    const now = { ...both, hashLocks: 0 }
    const later = { ...either, hashLocks: 0 }

    expect(summaryOf({ context: 'tr', soloPaths: [1], paths: [now, later] })).toBe(
      '2-of-2 decaying · Taproot',
    )
    expect(summaryOf({ context: 'tr', soloPaths: [0], paths: [later, now] })).toBe(
      '2-of-2 decaying · Taproot',
    )
  })

  // A wait in blocks is a rough time: one block may take a second or an hour.
  it('names a wait in blocks as a rough time', () => {
    const path = { signers: [{ threshold: 1, keys: [0] }], after: null, hashLocks: 0 }
    const summary = (older: number) =>
      summaryOf({ context: 'tr', soloPaths: [0], paths: [{ ...path, older }] })

    expect(summary(1)).toBe('Solo after ~10 minutes · Taproot')
    expect(summary(144)).toBe('Solo after ~24 hours · Taproot')
    expect(summary(52_560)).toBe('Solo after ~1 yr · Taproot')
  })

  // Two of the three after a day, but only with a secret too: waiting alone opens nothing.
  it('calls no wallet decaying whose later path asks for more than its wait', () => {
    const all = { signers: [{ threshold: 3, keys: [0, 1, 2] }], older: null, after: null }
    const fewer = { signers: [{ threshold: 2, keys: [0, 1, 2] }], older: 144, after: null }
    const summary = (later: Partial<SpendConditions>) =>
      summaryOf({
        context: 'wsh',
        soloPaths: [],
        paths: [
          { ...all, hashLocks: 0 },
          { ...fewer, hashLocks: 0, ...later },
        ],
      })

    expect(summary({})).toBe('3-of-3 decaying · SegWit v0 · Cosigned')
    expect(summary({ hashLocks: 1 })).toBe('2 spend paths · SegWit v0 · Cosigned')
    expect(summary({ after: 900_000 })).toBe('2 spend paths · SegWit v0 · Cosigned')
  })

  // Alice and Bob now, or Carol or Dave after a day: fewer signatures later, from other people.
  it('calls no wallet decaying whose later path is signed by other keys', () => {
    expect(
      summaryOf({
        context: 'wsh',
        soloPaths: [],
        paths: [
          { signers: [{ threshold: 2, keys: [0, 1] }], older: null, after: null, hashLocks: 0 },
          { signers: [{ threshold: 1, keys: [2, 3] }], older: 144, after: null, hashLocks: 0 },
        ],
      }),
    ).toBe('2 spend paths · SegWit v0 · Cosigned')
  })

  // Taproot writes a 1-of-3 as a path for each key, and each of its holders can spend now.
  it('summarizes a 1-of-N that has a path for each key', () => {
    const paths = [0, 1, 2].map((key) => ({
      signers: [{ threshold: 1, keys: [key] }],
      older: null,
      after: null,
      hashLocks: 0,
    }))

    expect(summaryOf({ context: 'tr', soloPaths: [1], paths })).toBe('1-of-3 · Taproot')
  })

  const owner = { signers: [{ threshold: 1, keys: [0] }], older: null, after: null, hashLocks: 0 }
  const recovery = { ...owner, signers: [{ threshold: 1, keys: [1] }], older: 52_560 }

  it('summarizes solo + timed recovery wallets', () => {
    expect(summaryOf({ context: 'tr', soloPaths: [0], paths: [owner, recovery] })).toBe(
      'Solo + ~1 yr recovery · Taproot',
    )
  })

  // Alice now, Alice with Bob after a day, or Bob alone after a year: once Alice's key is lost
  // only the year-long path is left, so the day is no recovery's wait.
  it("names the wait of the paths that open without the owner's key", () => {
    const together = { ...owner, signers: [{ threshold: 2, keys: [0, 1] }], older: 144 }
    const sooner = { ...owner, older: 144 }

    expect(summaryOf({ context: 'tr', soloPaths: [0], paths: [owner, together, recovery] })).toBe(
      'Solo + ~1 yr recovery · Taproot',
    )
    expect(summaryOf({ context: 'tr', soloPaths: [0, 1], paths: [owner, sooner, recovery] })).toBe(
      'Solo + ~1 yr recovery · Taproot',
    )
    expect(
      summaryOf({
        context: 'tr',
        soloPaths: [0],
        paths: [owner, { ...together, hashLocks: 1 }, recovery],
      }),
    ).toBe('Solo + ~1 yr recovery · Taproot')
    expect(
      summaryOf({
        context: 'tr',
        soloPaths: [0],
        paths: [owner, together, { ...recovery, after: 900_000 }],
      }),
    ).toBe('Solo + 1 backup · Taproot')
    expect(summaryOf({ context: 'tr', soloPaths: [0], paths: [owner, together] })).toBe(
      '2 spend paths · Taproot',
    )
  })

  // Both keys come from one recovery phrase, as two of its accounts: losing the phrase loses the
  // key that waits a year too.
  it("counts no path as recovery that one of the seed's other keys signs", () => {
    const paths = [owner, recovery]

    expect(summaryOf({ context: 'tr', heldKeys: [0, 1], soloPaths: [0, 1], paths })).toBe(
      '2 spend paths · Taproot',
    )
    expect(summaryOf({ context: 'tr', heldKeys: [0], soloPaths: [0], paths })).toBe(
      'Solo + ~1 yr recovery · Taproot',
    )
  })

  it("promises the recovery key's holder no spend before its own path opens", () => {
    expect(summaryOf({ context: 'tr', soloPaths: [1], paths: [owner, recovery] })).toBe(
      'Solo after ~1 yr · Taproot',
    )
    expect(
      summaryOf({
        context: 'tr',
        soloPaths: [1],
        paths: [owner, { ...recovery, older: null, after: 900_000 }],
      }),
    ).toBe('2 spend paths · Taproot')
  })

  // Alice or Bob now, or Carol after a year: Bob can move every coin today, so Alice has no solo
  // wallet with a recovery path, and Carol still waits for her own.
  it('calls no wallet solo that another key can also spend now', () => {
    const other = { ...owner, signers: [{ threshold: 1, keys: [1] }] }
    const heir = { ...recovery, signers: [{ threshold: 1, keys: [2] }] }
    const paths = [owner, other, heir]

    expect(summaryOf({ context: 'tr', soloPaths: [0], paths })).toBe('3 spend paths · Taproot')
    expect(summaryOf({ context: 'tr', soloPaths: [2], paths })).toBe('Solo after ~1 yr · Taproot')
    expect(
      summaryOf({
        context: 'wsh',
        soloPaths: [0],
        paths: [
          owner,
          { signers: [{ threshold: 2, keys: [1, 2] }], older: null, after: null, hashLocks: 0 },
        ],
      }),
    ).toBe('2 spend paths · SegWit v0')
  })

  // The summary reads no chain, so a block height or a date may have passed, and whoever made the
  // wallet may know a hash lock's secret: the other key may spend every new coin today.
  it('calls no wallet solo whose other path only a block height, a date or a secret holds shut', () => {
    const other = { ...owner, signers: [{ threshold: 1, keys: [1] }] }
    const heir = { ...recovery, signers: [{ threshold: 1, keys: [2] }] }
    const summary = (path: SpendConditions, soloPaths: number[]) =>
      summaryOf({ context: 'tr', soloPaths, paths: [owner, path, heir] })

    expect(summary({ ...other, after: 700_000 }, [0])).toBe('3 spend paths · Taproot')
    expect(summary({ ...other, hashLocks: 1 }, [0])).toBe('3 spend paths · Taproot')
    expect(summary({ ...other, after: 700_000 }, [2])).toBe('Solo after ~1 yr · Taproot')
    // A wait after each coin confirms keeps a new coin from that path, whatever else it asks, but
    // it may open before the heir's, so the summary names no wait.
    expect(summary({ ...other, older: 144, after: 700_000 }, [0])).toBe('Solo + 2 backup · Taproot')
  })

  // 1,024 seconds by the chain's clock, which no count of blocks orders against a year of them.
  it('names no wait beside a path that waits by the clock', () => {
    const byClock = { ...recovery, signers: [{ threshold: 1, keys: [2] }], older: 4_194_306 }
    const paths = [owner, recovery, byClock]

    expect(summaryOf({ context: 'tr', soloPaths: [0], paths })).toBe('Solo + 2 backup · Taproot')
    expect(summaryOf({ context: 'wsh', soloPaths: [0], paths })).toBe('Solo + 2 backup · SegWit v0')
    expect(summaryOf({ context: 'tr', soloPaths: [1], paths })).toBe('Solo after ~1 yr · Taproot')
    expect(summaryOf({ context: 'tr', soloPaths: [2], paths })).toBe('3 spend paths · Taproot')
    expect(summaryOf({ context: 'tr', soloPaths: [1, 2], paths })).toBe('3 spend paths · Taproot')
  })

  // The recovery key has a leaf that waits a year and one a block height holds shut, which the
  // chain may have passed: its holder may spend a new coin today.
  it('promises no wait to a key whose other path a block height, a date or a secret holds shut', () => {
    const byHeight = { ...recovery, older: null, after: 700_000 }
    const bySecret = { ...recovery, older: null, hashLocks: 1 }

    expect(
      summaryOf({ context: 'tr', soloPaths: [1, 2], paths: [owner, recovery, byHeight] }),
    ).toBe('3 spend paths · Taproot')
    expect(
      summaryOf({ context: 'tr', soloPaths: [1, 2], paths: [owner, recovery, bySecret] }),
    ).toBe('3 spend paths · Taproot')
  })

  // Its key is in the wallet, but on no path Saffron can sign along.
  it('tells a seed that signs no path that it cosigns nothing', () => {
    const paths = [
      { signers: [{ threshold: 2, keys: [0, 1] }], older: null, after: null, hashLocks: 0 },
    ]

    const asked = { context: 'tr' as const, heldKeys: [0], soloPaths: [], paths }

    expect(describeWalletPolicy({ ...asked, cosigns: false })).toBe("2-of-2 · Taproot · Can't sign")
    expect(describeWalletPolicy({ ...asked, cosigns: true })).toBe('2-of-2 · Taproot · Cosigned')
  })

  it('says what a single path asks beside its signatures, or promises nothing', () => {
    const one = (path: SpendConditions, soloPaths: number[]) =>
      summaryOf({ context: 'tr', soloPaths, paths: [path] })
    const multisig = { ...owner, signers: [{ threshold: 2, keys: [0, 1, 2] }] }

    expect(one(owner, [0])).toBe('Solo vault · Taproot')
    expect(one({ ...owner, older: 52_560 }, [0])).toBe('Solo after ~1 yr · Taproot')
    expect(one({ ...owner, hashLocks: 1 }, [0])).toBe('Miniscript · Taproot')
    expect(one({ ...owner, after: 900_000 }, [0])).toBe('Miniscript · Taproot')
    expect(one({ ...multisig, older: 144 }, [])).toBe('2-of-3 after ~24 hours · Taproot · Cosigned')
    expect(one({ ...multisig, hashLocks: 1 }, [])).toBe('Miniscript · Taproot · Cosigned')
  })

  // One of Alice and Bob with one of Carol and Dave: a seed holding Alice's and Carol's keys spends
  // alone, and so do Bob and Dave together, without it.
  it('calls no path solo, or a multisig, whose signers come in more than one group', () => {
    const groups = [
      { threshold: 1, keys: [0, 1] },
      { threshold: 1, keys: [2, 3] },
    ]
    const path = { ...owner, signers: groups }
    const paths = [path]

    expect(summaryOf({ context: 'wsh', soloPaths: [0], paths })).toBe('Miniscript · SegWit v0')
    expect(summaryOf({ context: 'wsh', soloPaths: [], paths })).toBe(
      'Miniscript · SegWit v0 · Cosigned',
    )
    expect(summaryOf({ context: 'wsh', soloPaths: [0], paths: [{ ...path, older: 144 }] })).toBe(
      'Miniscript · SegWit v0',
    )
  })

  it("counts no path as the owner's own that needs a preimage beside the signature", () => {
    expect(
      summaryOf({
        context: 'tr',
        soloPaths: [0],
        paths: [{ ...owner, hashLocks: 1 }, recovery],
      }),
    ).toBe('2 spend paths · Taproot')
  })

  it('names no wait for a path that a block height or a preimage holds shut longer', () => {
    const heir = { ...recovery, older: 144, after: 1_200_000 }

    expect(summaryOf({ context: 'tr', soloPaths: [1], paths: [owner, heir] })).toBe(
      '2 spend paths · Taproot',
    )
    expect(summaryOf({ context: 'tr', soloPaths: [0], paths: [owner, heir] })).toBe(
      'Solo + 1 backup · Taproot',
    )
    expect(
      summaryOf({
        context: 'tr',
        soloPaths: [1],
        paths: [owner, { ...recovery, hashLocks: 1 }],
      }),
    ).toBe('2 spend paths · Taproot')
  })

  it('drops the script type when it stands in its own row', () => {
    expect(policyWithoutScriptType('Solo after ~1 yr · Taproot', 'tr')).toBe('Solo after ~1 yr')
    expect(policyWithoutScriptType('2-of-3 · Taproot · Cosigned', 'tr')).toBe('2-of-3 · Cosigned')
    expect(policyWithoutScriptType("3 spend paths · SegWit v0 · Can't sign", 'wsh')).toBe(
      "3 spend paths · Can't sign",
    )
  })
})
