import { formatBitcoin, stepFeeRate } from '../format'
import { inscriptions } from '../sample/inscriptions'
import { rates, type WalletId } from '../sample/wallets'
import { actionsOn } from './actions'
import { amountProblem, availableTo, everything, pickedTotalOf, rateOf, ready } from './plan'
import { draw } from './screens/draw'
import { startingState, walletOf } from './state'

const schemes = { dark: 'dark', light: 'light', system: 'light dark' }
const textFields = ['to', 'amount', 'custom'] as const
const hoverCloseMilliseconds = 150

export type MountedPopup = {
  showInscription: (index: number) => void
}

// The popup as a small working wallet, drawn inside the element given. It keeps its own sample
// coins, so a send spends them and a lock holds them. Nothing leaves the page.
export function mountPopup(root: HTMLElement, walletId: WalletId): MountedPopup {
  const state = startingState(walletId)
  const thumbPositions = new Map<string, number>()

  let view = ''
  let over = ''
  let timer: ReturnType<typeof setTimeout> | undefined
  let hoverTimer: ReturnType<typeof setTimeout> | undefined
  let pressing = false // a press on the popup is under way
  let scrimDown = false // pointer down began on the scrim
  let stale = false // the state has moved on from what is drawn

  const syncScrollFade = () => {
    const main = root.querySelector<HTMLElement>('.popup-main')

    if (!main) return

    const update = () => {
      main.classList.toggle('has-more', main.scrollHeight - main.scrollTop - main.clientHeight > 6)
    }

    main.addEventListener('scroll', update, { passive: true })
    requestAnimationFrame(update)
  }

  const animateThumbs = () => {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches

    for (const track of root.querySelectorAll<HTMLElement>('[data-tabs]')) {
      const key = track.dataset.tabs ?? ''
      const index = Number(track.dataset.active ?? '-1')
      const thumb = track.querySelector<HTMLElement>('.popup-thumb')
      const previous = thumbPositions.get(key)

      if (index >= 0) thumbPositions.set(key, index)

      if (thumb && !reduced && previous !== undefined && previous !== index && index >= 0) {
        thumb.animate(
          [
            { transform: `translateX(${previous * 100}%)` },
            { transform: `translateX(${index * 100}%)` },
          ],
          { duration: 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
        )
      }
    }
  }

  // What follows the fields as they are typed in, without drawing the screen again.
  const settle = () => {
    const button = root.querySelector('[data-ready]')
    const note = root.querySelector('[data-note]')

    if (button) {
      button.toggleAttribute('disabled', !ready(state))
      button.setAttribute('aria-disabled', String(!ready(state)))
    }

    if (!note) return

    const error = amountProblem(state.draft)
    const wallet = walletOf(state)
    const pickedTotal = pickedTotalOf(wallet, state.draft.picks)

    if (error !== null) {
      note.textContent = error
      note.classList.add('danger')
      return
    }

    note.classList.remove('danger')

    if (pickedTotal !== null) {
      note.textContent = `Picked: ${formatBitcoin(pickedTotal)} BTC`
      return
    }

    if (wallet.miniscript && state.draft.max) {
      note.textContent = 'The portal works out the most this path can send.'
      return
    }

    note.textContent = `Available: ${formatBitcoin(availableTo(state))} BTC`
  }

  // Draws the screen again, keeping where it was scrolled to and what had the focus.
  const render = () => {
    const active = document.activeElement
    const held = active instanceof HTMLElement && root.contains(active) ? active : null
    const { field, do: action, argument } = held?.dataset ?? {}
    const same = field
      ? `[data-field="${field}"]`
      : action && `[data-do="${action}"][data-argument="${argument}"]`
    const next = `${state.walletId} ${state.screen} ${state.tab} ${state.group} ${state.shown} ${state.collectionSlug}`
    const scrolled = next === view ? (root.querySelector('.popup-main')?.scrollTop ?? 0) : 0

    stale = false
    root.innerHTML = draw(state)
    root.style.colorScheme = schemes[state.theme]
    root.dataset.palette = state.palette
    view = next
    settle()
    syncScrollFade()
    animateThumbs()

    const above = `${state.menu} ${state.sheet?.kind} ${state.sheet?.key}`

    root.querySelector('.popup-menu, .popup-sheet')?.classList.toggle('settled', above === over)
    over = above

    const main = root.querySelector('.popup-main')
    const custom = root.querySelector<HTMLInputElement>('[data-field="custom"]')
    const inline = root.querySelector<HTMLInputElement>('[data-inline]')

    if (main) main.scrollTop = scrolled

    if (custom) {
      custom.focus({ preventScroll: true })
      custom.select()

      return
    }

    if (inline) {
      inline.focus({ preventScroll: true })
      inline.select()

      return
    }

    if (!held) return

    const again = state.menu
      ? root.querySelector<HTMLElement>('.popup-menu button:enabled')
      : same
        ? root.querySelector<HTMLElement>(same)
        : null

    ;(again ?? root).focus({ preventScroll: true })
  }

  const drawSoon = () => {
    setTimeout(() => {
      if (stale) render()
    })
  }

  const afterReply = (change: () => void, wait: number) => {
    clearTimeout(timer)

    timer = setTimeout(() => {
      if (!state.copied) return

      change()
      render()
    }, wait)
  }

  const schedule = (change: () => void, wait: number) => {
    setTimeout(() => {
      change()
      render()
    }, wait)
  }

  const actions = actionsOn(state, afterReply, schedule)
  const isAction = (name: string): name is keyof typeof actions => Object.hasOwn(actions, name)

  root.tabIndex = -1

  // Copy menu opens on hover over its header button and stays open while moving into the menu.
  root.addEventListener('pointerover', (event) => {
    if (event.pointerType !== 'mouse' || !(event.target instanceof Element)) return

    const trigger = event.target.closest('[data-hover-menu]')
    const panel = event.target.closest('.popup-menu.copy')

    if (trigger) {
      clearTimeout(hoverTimer)

      if (state.menu !== 'copy' && !state.sheet) {
        actions.openHoverMenu('copy')
        render()
      }

      return
    }

    if (panel && state.menu === 'copy') {
      clearTimeout(hoverTimer)
    }
  })

  root.addEventListener('pointerout', (event) => {
    if (event.pointerType !== 'mouse' || state.menu !== 'copy' || state.copied) return
    if (!(event.target instanceof Element)) return

    const fromCopy =
      event.target.closest('[data-hover-menu]') || event.target.closest('.popup-menu.copy')

    if (!fromCopy) return

    const into = event.relatedTarget instanceof Element ? event.relatedTarget : null
    const stillOnCopy =
      into !== null &&
      (into.closest('[data-hover-menu]') !== null || into.closest('.popup-menu.copy') !== null)

    if (stillOnCopy) return

    clearTimeout(hoverTimer)
    hoverTimer = setTimeout(() => {
      if (state.menu === 'copy' && !state.copied) {
        actions.closeHoverMenu('copy')
        render()
      }
    }, hoverCloseMilliseconds)
  })

  root.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return

    if (event.target.closest('a[href="#"]')) event.preventDefault()

    // Scrim dismissal only fires when the pointer press began on the scrim itself.
    if (event.target.classList.contains('popup-scrim')) {
      if (scrimDown) {
        actions.close()
        render()
      }

      scrimDown = false
      return
    }

    const pressed = event.target.closest<HTMLElement>('[data-do]')
    const { do: action = '', argument = '' } = pressed?.dataset ?? {}
    const refused = pressed?.matches(':disabled, [aria-disabled="true"]') ?? true

    if (!refused && isAction(action)) {
      if (action !== 'review') state.draft.problem = ''

      actions[action](argument)
      stale = true
    }

    if (stale) render()
  })

  // A press with a pointer leaves no focus ring, and a key brings the rings back.
  root.addEventListener('pointerdown', (event) => {
    root.dataset.pointer = ''
    scrimDown = event.target instanceof Element && event.target.classList.contains('popup-scrim')
  })

  root.addEventListener('mousedown', () => {
    pressing = true
  })

  addEventListener('mouseup', () => {
    if (!pressing) return

    pressing = false
    drawSoon()
  })

  // The custom fee rate and inline rename/label fields commit on focusout.
  root.addEventListener('focusout', (event) => {
    if (!(event.target instanceof HTMLInputElement)) return

    const { target } = event
    const inlineKind = target.dataset.inline

    if (inlineKind === 'wallet-name' && state.renamingWallet) {
      actions.saveWalletName(target.value)
      stale = true
      if (!pressing) drawSoon()
      return
    }

    if (inlineKind === 'coin-label' && state.editingCoinLabel) {
      actions.saveCoinLabel(target.value)
      stale = true
      if (!pressing) drawSoon()
      return
    }

    const { draft } = state

    if (!draft.editing || target.dataset.field !== 'custom') return

    const valid = rateOf({ rate: 'custom', custom: draft.custom.trim() }) !== null

    draft.custom = valid ? draft.custom.trim() : draft.previousCustom
    draft.rate = valid ? 'custom' : draft.previousRate
    draft.editing = false
    stale = true

    if (draft.max) draft.amount = everything(walletOf(state), draft)
    if (!pressing) drawSoon()
  })

  root.addEventListener('input', (event) => {
    if (!(event.target instanceof HTMLInputElement)) return

    const { target } = event

    if (target.dataset.field === 'password') {
      state.passwordDraft = target.value
      const button = root.querySelector('[data-password-ready]')

      if (button) {
        const disabled = target.value.trim() === ''

        button.toggleAttribute('disabled', disabled)
        button.setAttribute('aria-disabled', String(disabled))
      }

      return
    }

    const field = textFields.find((name) => name === target.dataset.field)

    if (!field) return

    state.draft[field] = target.value
    state.draft.problem = ''
    root.querySelector('.popup-notice.danger')?.remove()

    if (field === 'amount' && state.draft.max) {
      const max = root.querySelector('.popup-max')

      state.draft.max = false
      if (max) {
        max.setAttribute('aria-pressed', 'false')
        max.textContent = 'Max'
      }
    }

    settle()
  })

  root.addEventListener('change', (event) => {
    const { target } = event

    if (target instanceof HTMLSelectElement && target.dataset.field === 'autoLock') {
      state.autoLock = target.value
    }
  })

  root.addEventListener('keydown', (event) => {
    delete root.dataset.pointer

    // Arrow keys, Home and End navigate segmented tablists, matching packages/ui Tabs.
    if (
      event.target instanceof HTMLElement &&
      event.target.getAttribute('role') === 'tab' &&
      ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)
    ) {
      const tablist = event.target.closest('[role="tablist"]')
      const tabs = [...(tablist?.querySelectorAll<HTMLButtonElement>('[role="tab"]:enabled') ?? [])]
      const current = tabs.indexOf(event.target as HTMLButtonElement)

      if (current >= 0 && tabs.length > 0) {
        event.preventDefault()

        const nextIndex =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? tabs.length - 1
              : (current + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
        const nextTab = tabs[nextIndex]

        if (nextTab) {
          nextTab.click()
          const targetAction = nextTab.dataset.do
          const targetArgument = nextTab.dataset.argument

          if (targetAction && targetArgument) {
            root
              .querySelector<HTMLElement>(
                `[data-do="${targetAction}"][data-argument="${targetArgument}"]`,
              )
              ?.focus()
          }
        }

        return
      }
    }

    // ArrowUp / ArrowDown move through open menus.
    if (
      state.menu &&
      (event.key === 'ArrowDown' || event.key === 'ArrowUp') &&
      event.target instanceof HTMLElement &&
      event.target.closest('.popup-menu')
    ) {
      const items = [...root.querySelectorAll<HTMLButtonElement>('.popup-menu button:enabled')]
      const current = items.indexOf(event.target as HTMLButtonElement)

      if (items.length > 0) {
        event.preventDefault()
        const step = event.key === 'ArrowDown' ? 1 : -1

        items[(current + step + items.length) % items.length]?.focus()
        return
      }
    }

    if (event.target instanceof HTMLInputElement) {
      const { target } = event
      const inlineKind = target.dataset.inline

      if (inlineKind === 'wallet-name') {
        if (event.key === 'Enter') {
          event.preventDefault()
          actions.saveWalletName(target.value)
          render()
        } else if (event.key === 'Escape') {
          event.preventDefault()
          actions.cancelRenameWallet()
          render()
        }

        return
      }

      if (inlineKind === 'coin-label') {
        if (event.key === 'Enter') {
          event.preventDefault()
          actions.saveCoinLabel(target.value)
          render()
        } else if (event.key === 'Escape') {
          event.preventDefault()
          actions.cancelCoinLabel()
          render()
        }

        return
      }

      if (target.dataset.field === 'password' && event.key === 'Enter') {
        event.preventDefault()

        if (state.sheet?.kind === 'unlock-password') actions.savePassword()
        else if (state.screen === 'locked') actions.unlockPassword()

        render()
        return
      }

      const field = textFields.find((name) => name === target.dataset.field)

      if (field === 'custom') {
        if (event.key === 'Escape') {
          event.preventDefault()
          state.draft.rate = state.draft.previousRate
          state.draft.custom = state.draft.previousCustom
          state.draft.editing = false
          render()
          return
        }

        if (event.key === 'Enter') {
          event.preventDefault()
          target.blur()
          return
        }

        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault()
          const normalRate = rates.find((item) => item.id === 'normal')?.perByte ?? 5
          const stepped = stepFeeRate(
            state.draft.custom,
            event.key === 'ArrowUp' ? 1 : -1,
            event.shiftKey,
            normalRate,
          )

          state.draft.custom = stepped
          target.value = stepped
          settle()
          return
        }
      }

      if (event.key === 'Enter' && field && !walletOf(state).miniscript) {
        actions.review()
        render()
        return
      }
    }

    if (event.key === 'Escape' && (state.menu || state.sheet)) {
      actions.close()
      render()
    }
  })

  render()

  return {
    showInscription(index) {
      const sample = inscriptions[index]

      if (!sample) return

      const held = state.wallets.savings.inscriptions.find((each) => each.id === sample.id)

      if (!held) return

      actions.wallet('savings')
      actions.tab('inscriptions')
      actions.inscription(held.id)
      render()
    },
  }
}
