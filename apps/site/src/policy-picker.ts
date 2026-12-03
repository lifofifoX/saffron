import { present } from './checks'
import { exampleWallets, roughly } from './policies'

type Places = {
  kinds: HTMLElement
  select: HTMLSelectElement
  summary: HTMLElement
  policy: HTMLElement
  paths: HTMLElement
}

// The picker of example wallets, as a sliding track of choices and a dropdown on narrow screens:
// picking one shows its policy and spend paths, and hovering either traces the matching clause.
export function mountPolicyPicker({ kinds, select, summary, policy, paths }: Places) {
  kinds.innerHTML =
    '<span class="track-thumb" aria-hidden="true"></span>' +
    exampleWallets
      .map(({ id, name }) => `<button type="button" value="${id}">${name}</button>`)
      .join('')

  select.innerHTML = exampleWallets
    .map(({ id, name }) => `<option value="${id}">${name}</option>`)
    .join('')

  const thumb = present(kinds.querySelector<HTMLElement>('.track-thumb'), 'track thumb')

  const moveThumb = (animate: boolean) => {
    const active = kinds.querySelector<HTMLElement>('button[aria-pressed="true"]')

    if (!active) return

    if (!animate) thumb.style.transition = 'none'

    thumb.style.width = `${active.offsetWidth}px`
    thumb.style.transform = `translateX(${active.offsetLeft - 4}px)`

    if (!animate) {
      void thumb.offsetWidth
      thumb.style.transition = ''
    }
  }

  const tracePath = (pathIndex: string | null) => {
    for (const element of policy.querySelectorAll<HTMLElement>('.clause')) {
      element.classList.toggle('is-lit', pathIndex !== null && element.dataset.path === pathIndex)
      element.classList.toggle('is-dim', pathIndex !== null && element.dataset.path !== pathIndex)
    }

    for (const element of paths.querySelectorAll<HTMLElement>('.path-row')) {
      element.classList.toggle('is-lit', pathIndex !== null && element.dataset.path === pathIndex)
    }
  }

  const pick = (id: string, animate: boolean) => {
    const wallet = present(
      exampleWallets.find((each) => each.id === id),
      'example wallet',
    )

    for (const button of kinds.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.value === id))
    }

    select.value = id
    summary.textContent = wallet.summary
    policy.innerHTML = wallet.policy
    paths.innerHTML = wallet.paths
      .map(({ who, after }, index) =>
        after === 0
          ? `<div class="path-row" data-path="${index}"><dt><span class="path-dot immediate"></span><span>${who}</span></dt><dd><span class="tag ready">Anytime</span></dd></div>`
          : `<div class="path-row" data-path="${index}"><dt><span class="path-dot locked"></span><span>${who}</span></dt><dd class="waits"><span>After ${after.toLocaleString('en-US')} blocks</span><small>${roughly(after)}</small></dd></div>`,
      )
      .join('')

    requestAnimationFrame(() => moveThumb(animate))
  }

  kinds.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest('button') : null

    if (button) pick(button.value, true)
  })

  select.addEventListener('change', () => pick(select.value, true))

  paths.addEventListener('pointerover', (event) => {
    const row =
      event.target instanceof Element ? event.target.closest<HTMLElement>('.path-row') : null

    if (row?.dataset.path) tracePath(row.dataset.path)
  })

  paths.addEventListener('pointerleave', () => tracePath(null))

  policy.addEventListener('pointerover', (event) => {
    const clause =
      event.target instanceof Element ? event.target.closest<HTMLElement>('.clause') : null

    if (clause?.dataset.path) tracePath(clause.dataset.path)
  })

  policy.addEventListener('pointerleave', () => tracePath(null))

  addEventListener('resize', () => moveThumb(false))
  document.fonts?.ready.then(() => moveThumb(false))

  pick('inheritance', false)
}
