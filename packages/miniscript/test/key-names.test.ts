import { describe, expect, it } from 'vitest'
import {
  checkKeyNames,
  defaultKeyName,
  distinctKeyNames,
  isKeyName,
  keptKeyName,
  keyNameFromWalletName,
  keyNameProblem,
  keyNamesFromHolders,
  namedScript,
  shownKeyNames,
  type WalletAnalysis,
} from '../src'

function analysisOf(template: string, unspendable: boolean[]): WalletAnalysis {
  return {
    walletPolicy: { template, keys: unspendable.map(() => 'key') },
    keys: unspendable.map((flag) => ({ unspendable: flag })),
  } as WalletAnalysis
}

describe('key names', () => {
  it('writes each key of the script as its name, and the unspendable key as such', () => {
    const analysis = analysisOf('tr(@0/**,{pk(@1/**),and_v(v:pk(@2/**),older(10))})', [
      true,
      false,
      false,
    ])

    expect(namedScript(analysis, ['', 'Cold', 'Hot'])).toBe(
      'tr(unspendable,{pk(Cold),and_v(v:pk(Hot),older(10))})',
    )
    expect(namedScript(analysis, ['', '', 'Hot'])).toBe(
      'tr(unspendable,{pk(Key A),and_v(v:pk(Hot),older(10))})',
    )
  })

  it('shows a key nobody named as its letter among the keys that sign', () => {
    const analysis = analysisOf('tr(@0/**,{pk(@1/**),pk(@2/**)})', [true, false, false])

    expect(shownKeyNames(analysis, ['', '', ''])).toEqual(['', 'Key A', 'Key B'])
    expect(shownKeyNames(analysis, ['', 'Cold'])).toEqual(['', 'Cold', 'Key B'])
    expect([0, 25, 26, 27, 52].map(defaultKeyName)).toEqual([
      'Key A',
      'Key Z',
      'Key AA',
      'Key AB',
      'Key BA',
    ])
  })

  it('reads a name only shown for a key nobody named, as older backups kept it, as none', () => {
    const analysis = analysisOf('wsh(multi(1,@0/**,@1/**))', [false, false])

    expect(['Key @1', 'Key C', 'Cold', ''].map(keptKeyName)).toEqual(['', '', 'Cold', ''])
    expect(shownKeyNames(analysis, ['Key @0', 'Key @1'])).toEqual(['Key A', 'Key B'])
  })

  it('needs one name of at most 20 characters for each key', () => {
    const analysis = analysisOf('wsh(multi(1,@0/**,@1/**))', [false, false])

    expect(() => checkKeyNames(['Cold', 'Hot'], analysis)).not.toThrow()
    expect(() => checkKeyNames(['Cold'], analysis)).toThrow("Name each of the wallet's 2 keys")
    expect(() => checkKeyNames(['Cold', 'x'.repeat(21)], analysis)).toThrow()
  })

  // A real key named as the script writes the unspendable one would read as a key nobody holds.
  it('takes no key named as the unspendable key is written, in any case', () => {
    const analysis = analysisOf('tr(@0/**,and_v(v:pk(@1/**),pk(@2/**)))', [false, false, false])
    const message = (name: string) =>
      `No key can be named ${name}: that is how Taproot's unspendable key is written`

    expect(() => checkKeyNames(['unspendable', '', 'Bob'], analysis)).toThrow(
      message('unspendable'),
    )
    expect(() => checkKeyNames(['Unspendable', '', 'Bob'], analysis)).toThrow()
    expect(keyNameProblem(['', '', 'Bob'], 0, 'UNSPENDABLE')).toBe(message('UNSPENDABLE'))
    expect(keyNameFromWalletName('unspendable')).toBeNull()
    expect(namedScript(analysis, ['unspendable', 'Alice', 'Bob'])).toBe(
      'tr(Key A,and_v(v:pk(Alice),pk(Bob)))',
    )
  })

  it('takes no name for two keys, and reads one a wallet already has twice as the first key’s', () => {
    const analysis = analysisOf('wsh(multi(2,@0/**,@1/**,@2/**))', [false, false, false])

    expect(() => checkKeyNames(['Cold', 'Cold', ''], analysis)).toThrow('Two keys are named Cold')
    expect(() => checkKeyNames(['', '', ''], analysis)).not.toThrow()
    expect(() => checkKeyNames(['Key @0', 'Key A', ''], analysis)).not.toThrow()
    expect(distinctKeyNames(['Cold', 'Cold', 'Hot', 'unspendable'])).toEqual([
      'Cold',
      '',
      'Hot',
      '',
    ])
  })

  it('takes names a policy could write, shown names, and none', () => {
    expect(['', 'Cold', 'a_1', 'Key @3', 'Key B'].every(isKeyName)).toBe(true)
    expect(['A),pk(B', 'Cold key', '\u202eCold', '1st', 'Key @', 'Key b'].some(isKeyName)).toBe(
      false,
    )
  })

  it('gives a key a name a policy could write, that no other key has', () => {
    expect(keyNameProblem(['Alice', ''], 1, 'Bob')).toBeNull()
    expect(keyNameProblem(['Alice', ''], 0, 'Alice')).toBeNull()
    expect(keyNameProblem(['Alice', ''], 1, 'Alice')).toBe('Another key is already named Alice')
    expect(keyNameProblem(['Alice', ''], 1, 'Key B')).toBe(
      'Key names start with a letter, up to 20 letters, digits or _',
    )
  })

  it("makes a key name from a wallet's name, or none when it can't start with a letter", () => {
    expect(keyNameFromWalletName('Wallet 1')).toBe('Wallet1')
    expect(keyNameFromWalletName('my cold-storage seed')).toBe('MyColdStorageSeed')
    expect(keyNameFromWalletName('A very long wallet name indeed')).toBe('AVeryLongWalletNameI')
    expect(keyNameFromWalletName('1st')).toBeNull()
    expect(keyNameFromWalletName('🔑')).toBeNull()
  })

  it('names each unnamed key after the wallet holding it, once, and leaves the rest unnamed', () => {
    const analysis = analysisOf('tr(@0/**,{pk(@1/**),pk(@2/**),pk(@3/**)})', [
      true,
      false,
      false,
      false,
    ])
    const holders = [null, 'Hot', 'Hot', null]
    const holderOf = (position: number) => holders[position] ?? null

    expect(keyNamesFromHolders(analysis, [], holderOf)).toEqual(['', 'Hot', 'Hot_2', ''])
    expect(keyNamesFromHolders(analysis, ['', 'Key @1', 'Hot', 'Cold'], holderOf)).toEqual([
      '',
      'Hot_2',
      'Hot',
      'Cold',
    ])
  })

  // In a backup someone else wrote, their key named as this user's wallet names its own would read
  // as the user's, and push the user's own key to _2.
  it("keeps a wallet's name, numbered or not, for the keys that wallet holds", () => {
    const analysis = analysisOf('wsh(multi(2,@0/**,@1/**,@2/**))', [false, false, false])
    const holderOf = (position: number) => (position === 1 ? 'Wallet 1' : null)

    expect(keyNamesFromHolders(analysis, ['Wallet1', '', 'Bob'], holderOf)).toEqual([
      '',
      'Wallet1',
      'Bob',
    ])
    expect(keyNamesFromHolders(analysis, ['Wallet1_2', '', 'Wallet1_x'], holderOf)).toEqual([
      '',
      'Wallet1',
      'Wallet1_x',
    ])
    expect(keyNamesFromHolders(analysis, ['Cold', 'Mine', 'Cold'], holderOf)).toEqual([
      'Cold',
      'Mine',
      '',
    ])
  })

  // Default names are Wallet 1, Wallet 2…, so the name of another of the user's wallets is a free
  // guess, and so is one that differs from theirs by case or an underscore.
  it("keeps the names of the user's other wallets, and look-alikes of them, off keys none holds", () => {
    const analysis = analysisOf('wsh(multi(2,@0/**,@1/**,@2/**))', [false, false, false])
    const holderOf = (position: number) => (position === 1 ? 'Wallet 2' : null)
    const shown = (first: string, third = '') =>
      keyNamesFromHolders(analysis, [first, '', third], holderOf, ['Wallet 1', 'Wallet 2'])

    expect(shown('Wallet1')).toEqual(['', 'Wallet2', ''])

    for (const lookalike of [
      'wallet1',
      'WALLET2',
      'Wallet_1',
      'Wallet1_',
      'Wallet1__2',
      'wallet_2_3',
      'Wallet1_2_',
      'Wallet1_2_3',
      'Wallet_1_2',
    ]) {
      expect(shown(lookalike)).toEqual(['', 'Wallet2', ''])
    }

    expect(shown('Wallet10', 'Wallet1x')).toEqual(['Wallet10', 'Wallet2', 'Wallet1x'])
    expect(shown('Bob', 'Carol_2')).toEqual(['Bob', 'Wallet2', 'Carol_2'])
    expect(keyNamesFromHolders(analysis, ['Wallet1', '', ''], holderOf)).toEqual([
      'Wallet1',
      'Wallet2',
      '',
    ])
  })

  it('reads a numbered name of a long wallet name, cut to fit, as that wallet’s', () => {
    const analysis = analysisOf('wsh(multi(1,@0/**,@1/**))', [false, false])
    const holderOf = () => null
    const own = ['A very long wallet name indeed']

    expect(keyNamesFromHolders(analysis, ['AVeryLongWalletNam_2', 'Bob'], holderOf, own)).toEqual([
      '',
      'Bob',
    ])
  })
})
