import { oneOf, present } from '../checks'
import { listedCoins, needsPickSheet, outpointOf } from '../sample/holdings'
import { type CollectionSlug, collectionCatalog } from '../sample/inscriptions'
import { address } from '../sample/made-up'
import { type LaneName, rates, type WalletId } from '../sample/wallets'
import {
  amountOf,
  currentPicks,
  everything,
  planBitcoin,
  planBump,
  planConsolidation,
  planInscription,
  rateOf,
  ready,
  sendsInscription,
} from './plan'
import {
  coinSortNames,
  collectionSortNames,
  emptyDraft,
  groupNames,
  inscriptionAddressModes,
  paletteNames,
  pickerGroupNames,
  type ScreenName,
  type State,
  screenNames,
  sheetKinds,
  shownInscription,
  startingState,
  tabNames,
  themeNames,
  toolbarNames,
  walletOf,
} from './state'

const laneNames = ['bitcoin', 'protected'] as const satisfies LaneName[]
const walletIds = ['savings', 'treasury'] as const satisfies WalletId[]

// The recipients the send screens open with, so a visitor can go straight on to Review.
const sampleRecipients: Partial<Record<ScreenName, string>> = {
  send: address('bc1q', 97),
  'send-inscription': address('bc1p', 98),
}

const menuReplyMilliseconds = 500
const replyMilliseconds = 1500
const checkMilliseconds = 320

function parsed(key: string): [name: string, value: string] {
  const cut = key.indexOf(':')

  if (cut < 0) return [key, '']

  return [key.slice(0, cut), key.slice(cut + 1)]
}

function isCollectionSlug(value: string): value is CollectionSlug {
  return Object.hasOwn(collectionCatalog, value)
}

// What each press does to the popup's state, by the name its element carries. `afterReply` runs a
// change once a copy's reply has shown for a moment.
export function actionsOn(
  state: State,
  afterReply: (change: () => void, wait: number) => void,
  schedule: (change: () => void, wait: number) => void,
) {
  const wallet = () => walletOf(state)

  const go = (name: ScreenName) => {
    state.trail.push({
      screen: state.screen,
      shown: state.shown,
      collectionSlug: state.collectionSlug,
    })
    state.screen = name
    state.menu = null
    state.sheet = null
    state.copied = null
    state.renamingWallet = null
    state.editingCoinLabel = false
  }

  const back = () => {
    const last = state.trail.pop()

    state.screen = last?.screen ?? 'home'
    state.menu = null
    state.sheet = null
    state.copied = null
    state.renamingWallet = null
    state.editingCoinLabel = false

    if (last) {
      state.shown = last.shown
      state.collectionSlug = last.collectionSlug
    }
  }

  const home = () => {
    state.trail = []
    state.screen = 'home'
    state.menu = null
    state.sheet = null
    state.copied = null
    state.renamingWallet = null
    state.editingCoinLabel = false
    state.bump = null
  }

  return {
    back,
    home,
    tab: (name) => {
      state.tab = oneOf(tabNames, name)
      state.menu = null
    },
    group: (name) => {
      state.group = oneOf(groupNames, name)
      state.menu = null
    },
    coinSort: (name) => {
      state.coinSort = oneOf(coinSortNames, name)
      state.menu = null
    },
    collectionSort: (name) => {
      state.collectionSort = oneOf(collectionSortNames, name)
      state.menu = null
    },
    pickerGroup: (name) => {
      state.picker.group = oneOf(pickerGroupNames, name)
      state.menu = null
    },
    pickerSort: (name) => {
      state.picker.sort = oneOf(coinSortNames, name)
      state.menu = null
    },
    lane: (name) => {
      state.lane = oneOf(laneNames, name)
      state.copied = null
    },
    screen: (name) => {
      const screen = oneOf(screenNames, name)
      const recipient = sampleRecipients[screen]

      go(screen)

      if (screen === 'receive') state.picked = { bitcoin: null, protected: null }
      if (screen === 'consolidate') state.draft = emptyDraft()
      if (recipient) state.draft = emptyDraft(recipient)
    },
    openPicker: () => {
      const valid = currentPicks(wallet(), state.draft.picks)

      state.picker = {
        group: 'available',
        sort: 'largest',
        picks: valid ? [...valid] : null,
      }
      go('choose-coins')
    },
    togglePick: (outpoint) => {
      const entry = listedCoins(wallet(), true).find((item) => item.key === outpoint)

      if (!entry) return

      const current = state.picker.picks ?? []

      if (current.includes(outpoint)) {
        const next = current.filter((key) => key !== outpoint)

        state.picker.picks = next.length > 0 ? next : null
        return
      }

      if (needsPickSheet(entry)) {
        state.sheet = { kind: 'pick-confirm', key: outpoint }
        return
      }

      state.picker.picks = [...current, outpoint]
    },
    confirmPick: (outpoint) => {
      const current = state.picker.picks ?? []

      if (!current.includes(outpoint)) {
        state.picker.picks = [...current, outpoint]
      }

      state.sheet = null
    },
    clearPicks: () => {
      state.picker.picks = null
    },
    applyPicks: () => {
      const valid = currentPicks(wallet(), state.picker.picks)

      state.draft.picks = valid
      if (state.draft.max) state.draft.amount = everything(wallet(), state.draft)
      back()
    },
    openBump: (key) => {
      const [kind, txid] = parsed(key)

      if (kind !== 'speed-up' && kind !== 'cancel') return

      const entry = wallet().activity.find((item) => item.id === txid)
      const stuckRate = entry?.bump?.feeRate ?? 5
      const higherPreset = rates.find((item) => item.perByte > stuckRate)

      state.bump = { kind, txid }
      state.draft = emptyDraft()

      if (higherPreset) {
        state.draft.rate = higherPreset.id
      } else {
        state.draft.rate = 'custom'
        state.draft.custom = String(stuckRate + 2)
      }

      go('bump')
    },
    collection: (slug) => {
      if (!isCollectionSlug(slug)) return

      state.collectionSlug = slug
      go('collection')
    },
    inscription: (id) => {
      state.shown = id
      go('inscription')
    },
    pick: (key) => {
      const [lane, index] = parsed(key)

      state.picked[oneOf(laneNames, lane)] = Number(index)
      back()
    },
    add: () => {
      const kept = wallet().protected
      const index = present(kept.at(-1), 'protected address').index + 1

      kept.push({ index, address: address('bc1p', 900 + index) })
      state.picked.protected = index
      back()
    },
    primary: (index) => {
      wallet().primary = Number(index)
      state.menu = null
    },
    remove: (index) => {
      const held = wallet()

      held.protected = held.protected.filter((entry) => entry.index !== Number(index))
      state.menu = null

      if (held.primary === Number(index)) held.primary = 0
      if (state.picked.protected === Number(index)) state.picked.protected = null
    },
    menu: (name) => {
      state.menu = state.menu === name ? null : name
      state.copied = null
    },
    openHoverMenu: (name) => {
      if (state.menu !== name) {
        state.menu = name
        state.copied = null
      }
    },
    closeHoverMenu: (name) => {
      if (state.menu === name) {
        state.menu = null
        state.copied = null
      }
    },
    sheet: (raw) => {
      const [kind, key] = parsed(raw)

      state.sheet = { kind: oneOf(sheetKinds, kind), key }
      state.menu = null
      state.copied = null
      state.editingCoinLabel = false
      state.passwordDraft = ''
    },
    close: () => {
      state.menu = null
      state.sheet = null
      state.editingCoinLabel = false
      state.passwordDraft = ''
    },
    wallet: (id) => {
      const next = oneOf(walletIds, id)

      if (!state.walletOrder.includes(next)) return

      state.walletId = next
      state.tab = 'activity'
      state.group = 'payment'
      state.lane = 'bitcoin'
      state.draft = emptyDraft()
      home()
    },
    details: (id) => {
      const target = oneOf(walletIds, id)

      state.walletId = target
      go('details')
    },
    startRenameWallet: (id) => {
      state.renamingWallet = oneOf(walletIds, id)
      state.menu = null
    },
    saveWalletName: (name) => {
      if (!state.renamingWallet) return

      const trimmed = name.trim().slice(0, 40)

      if (trimmed) state.wallets[state.renamingWallet].name = trimmed

      state.renamingWallet = null
    },
    cancelRenameWallet: () => {
      state.renamingWallet = null
    },
    confirmRemoveWallet: (id) => {
      const target = oneOf(walletIds, id)

      state.walletOrder = state.walletOrder.filter((each) => each !== target)

      if (state.walletId === target) {
        state.walletId = state.walletOrder[0] ?? 'savings'
        state.trail = []
        state.draft = emptyDraft()
      }

      state.sheet = null
    },
    lock: () => {
      const outpoint = present(state.sheet, 'sheet').key
      const coin = wallet().coins.find((each) => outpointOf(each.id, each.output) === outpoint)

      if (coin) coin.locked = !coin.locked
    },
    startCoinLabel: () => {
      state.editingCoinLabel = true
    },
    saveCoinLabel: (label) => {
      const outpoint = state.sheet?.key

      if (!outpoint) return

      const trimmed = label.trim().slice(0, 80)
      const held = wallet()
      const coin = held.coins.find((each) => outpointOf(each.id, each.output) === outpoint)

      if (coin) {
        if (trimmed) coin.label = trimmed
        else delete coin.label
      } else {
        const inscription = held.inscriptions.find(
          (each) => outpointOf(each.outpoint, 0) === outpoint,
        )

        if (inscription) {
          if (trimmed) inscription.label = trimmed
          else delete inscription.label
        }
      }

      state.editingCoinLabel = false
    },
    removeCoinLabel: () => {
      const outpoint = state.sheet?.key

      if (!outpoint) return

      const held = wallet()
      const coin = held.coins.find((each) => outpointOf(each.id, each.output) === outpoint)

      if (coin) delete coin.label
      else {
        const inscription = held.inscriptions.find(
          (each) => outpointOf(each.outpoint, 0) === outpoint,
        )

        if (inscription) delete inscription.label
      }

      state.editingCoinLabel = false
    },
    cancelCoinLabel: () => {
      state.editingCoinLabel = false
    },
    fresh: () => {
      wallet().fresh += 1
      state.picked.bitcoin = null
      state.copied = null
    },
    // Copy shows its reply and writes nothing to the clipboard: the addresses here are made up.
    reply: (key) => {
      const fromMenu = key.startsWith('menu:')

      state.copied = key

      afterReply(
        () => {
          state.copied = null

          if (fromMenu) state.menu = null
        },
        fromMenu ? menuReplyMilliseconds : replyMilliseconds,
      )
    },
    max: () => {
      state.draft.max = !state.draft.max
      state.draft.amount = state.draft.max ? everything(wallet(), state.draft) : ''
    },
    rate: (id) => {
      const { draft } = state

      if (id === 'custom') {
        draft.previousRate = draft.rate
        draft.previousCustom = draft.custom
        draft.custom ||= String(rateOf(draft) ?? '')
        draft.editing = true

        return
      }

      draft.rate = oneOf(
        rates.map((rate) => rate.id),
        id,
      )
      draft.editing = false

      if (draft.max) draft.amount = everything(wallet(), draft)
    },
    review: () => {
      const rate = rateOf(state.draft)

      if (!ready(state) || rate === null) return

      const held = wallet()
      const txSeed = 81 + state.made
      let planned: ReturnType<typeof planBitcoin>

      if (state.screen === 'consolidate') {
        planned = planConsolidation(held, rate, txSeed)
      } else if (state.screen === 'bump' && state.bump) {
        const entry = held.activity.find((item) => item.id === state.bump?.txid)

        planned = entry
          ? planBump(held, entry, state.bump.kind, rate, txSeed)
          : { error: 'This transaction can no longer be bumped.' }
      } else if (sendsInscription(state)) {
        planned = planInscription(
          held,
          state.draft.to.trim(),
          shownInscription(state),
          rate,
          txSeed,
        )
      } else {
        planned = planBitcoin(
          held,
          state.draft.to.trim(),
          amountOf(state.draft),
          rate,
          currentPicks(held, state.draft.picks),
          state.draft.max,
          txSeed,
        )
      }

      if ('error' in planned) {
        state.draft.problem = planned.error

        return
      }

      state.draft.problem = ''
      state.made += 1
      state.plan = planned
      go('review')
    },
    confirm: () => {
      const plan = present(state.plan, 'plan')
      const spent = wallet()

      if (plan.bump?.kind === 'speed-up' || plan.bump?.kind === 'cancel') {
        // Remove the replaced transaction and any change coin it produced.
        const stuckTxid = plan.bump.stuckTxid

        spent.activity = spent.activity.filter((entry) => entry.id !== stuckTxid)
        spent.coins = spent.coins.filter(
          (coin) => coin.id !== stuckTxid && !plan.chosenCoins.includes(coin),
        )

        if (plan.bump.kind === 'cancel') {
          // Return any spent inscription coins back into the wallet.
          for (const item of plan.chosenInscriptions) {
            if (!spent.inscriptions.includes(item)) {
              spent.inscriptions.push({ ...item, outpoint: plan.id })
            }
          }

          if (plan.change > 0) {
            spent.coins.push({
              address: plan.changeAddress,
              sats: plan.change,
              locked: false,
              pending: true,
              confirmations: 0,
              role: 'payment',
              id: plan.id,
              output: plan.chosenInscriptions.length > 0 ? 1 : 0,
            })
            spent.fresh += 1
          }

          spent.activity.unshift({
            sats: -plan.fee,
            id: plan.id,
            confirmed: null,
            direction: 'moved',
          })
        } else {
          if (plan.change > 0) {
            spent.coins.push({
              address: plan.changeAddress,
              sats: plan.change,
              locked: false,
              pending: true,
              confirmations: 0,
              role: 'change',
              id: plan.id,
              output: 1,
            })
          }

          spent.activity.unshift({
            sats: -plan.leaving,
            id: plan.id,
            confirmed: null,
            direction: 'sent',
            bump: {
              feeRate: plan.rate,
              cancellable: true,
              recipient: plan.to,
              amount: plan.amount,
              fee: plan.fee,
              change: plan.change,
              changeAddress: plan.changeAddress,
              gift: plan.gift,
              spentCoins: plan.chosenCoins,
              spentInscriptions: plan.chosenInscriptions,
            },
          })
        }
      } else if (plan.bump?.kind === 'consolidate') {
        spent.coins = spent.coins.filter((coin) => !plan.chosenCoins.includes(coin))
        spent.coins.push({
          address: plan.changeAddress,
          sats: plan.change,
          locked: false,
          pending: true,
          confirmations: 0,
          role: 'payment',
          id: plan.id,
          output: 0,
        })
        spent.fresh += 1
        spent.activity.unshift({
          sats: -plan.fee,
          id: plan.id,
          confirmed: null,
          direction: 'moved',
        })
      } else {
        spent.coins = spent.coins.filter((coin) => !plan.chosenCoins.includes(coin))
        spent.inscriptions = spent.inscriptions.filter(
          (each) => !plan.chosenInscriptions.includes(each),
        )

        if (plan.change > 0) {
          spent.coins.push({
            address: plan.changeAddress,
            sats: plan.change,
            locked: false,
            pending: true,
            confirmations: 0,
            role: 'change',
            id: plan.id,
            output: 1,
          })
        }

        if (!state.sentRecipients.includes(plan.to)) {
          state.sentRecipients.push(plan.to)
        }

        spent.activity.unshift({
          sats: -plan.leaving,
          id: plan.id,
          confirmed: null,
          direction: 'sent',
          bump: {
            feeRate: plan.rate,
            cancellable: true,
            recipient: plan.to,
            amount: plan.amount,
            fee: plan.fee,
            change: plan.change,
            changeAddress: plan.changeAddress,
            gift: plan.gift,
            spentCoins: plan.chosenCoins,
            spentInscriptions: plan.chosenInscriptions,
          },
        })
      }

      state.draft = emptyDraft()
      state.bump = null
      state.trail = []
      state.screen = 'sent'
    },
    theme: (name) => {
      state.theme = oneOf(themeNames, name)
    },
    palette: (name) => {
      state.palette = oneOf(paletteNames, name)
    },
    toolbar: (name) => {
      state.toolbar = oneOf(toolbarNames, name)
    },
    inscriptionAddresses: (mode) => {
      state.inscriptionAddresses = oneOf(inscriptionAddressModes, mode)
    },
    collections: (choice) => {
      state.collectionsEnabled = choice === 'on'
    },
    checkConnection: () => {
      if (state.checkingConnection) return

      state.checkingConnection = true

      schedule(() => {
        state.checkingConnection = false
      }, checkMilliseconds)
    },
    savePassword: () => {
      if (!state.passwordDraft.trim()) return

      state.hasPassword = true
      state.passwordDraft = ''
      state.sheet = null
    },
    removePassword: () => {
      state.hasPassword = false
      state.passwordDraft = ''
      state.sheet = null
    },
    unlockPassword: () => {
      if (!state.passwordDraft) return

      state.passwordDraft = ''
      home()
    },
    resetDemo: () => {
      const fresh = startingState('savings')

      Object.assign(state, fresh)
    },
    jumpPortal: () => {
      document.getElementById('portal')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    },
  } satisfies Record<string, (argument: string) => void>
}
