import { icon } from './icons'
import { address } from './sample/made-up'

const protectedCount = 3

function groupedSample(value: string): string {
  return `${value.slice(0, 4)} ${value.slice(4, 8)} ${value.slice(8, 12)} … ${value.slice(-8, -4)} ${value.slice(-4)}`
}

// Interactive illustration of Saffron's two address lanes: a managed set of protected Taproot
// addresses, and fresh payment addresses that advance for every payment.
export function mountAddresses(place: HTMLElement) {
  let protectedSlot = 0
  let paymentIndex = 4

  const draw = (flashed: 'protected' | 'bitcoin' | null) => {
    const protectedAddress = groupedSample(address('bc1p', 900 + protectedSlot))
    const paymentAddress = groupedSample(address('bc1q', 500 + paymentIndex))
    const protectedLabel =
      protectedSlot === 0
        ? `Primary · 1 of ${protectedCount}`
        : `${protectedSlot + 1} of ${protectedCount}`

    place.innerHTML = `
      <div class="lane-card ${flashed === 'protected' ? 'is-protected-flash' : ''}">
        <span class="tile ordinals">${icon('shield')}</span>
        <div class="lane-body">
          <div class="lane-top">
            <span class="lane-title"><b>Protected</b><span class="lane-label">${protectedLabel}</span></span>
            <button type="button" class="lane-action ordinals" data-lane="protected" title="Switch protected address">
              <span>Next</span>
            </button>
          </div>
          <code>${protectedAddress}</code>
        </div>
      </div>
      <div class="lane-card ${flashed === 'bitcoin' ? 'is-fresh' : ''}">
        <span class="tile bitcoin">${icon('bitcoin')}</span>
        <div class="lane-body">
          <div class="lane-top">
            <span class="lane-title"><b>Bitcoin</b><span class="lane-label">#${paymentIndex} · Fresh</span></span>
            <button type="button" class="lane-action bitcoin" data-lane="bitcoin" title="Issue next unused payment address">
              ${icon('refresh', 12)}<span>Fresh</span>
            </button>
          </div>
          <code>${paymentAddress}</code>
        </div>
      </div>`
  }

  place.addEventListener('click', (event) => {
    const button =
      event.target instanceof Element
        ? event.target.closest<HTMLButtonElement>('[data-lane]')
        : null

    if (!button) return

    if (button.dataset.lane === 'protected') {
      protectedSlot = (protectedSlot + 1) % protectedCount
      draw('protected')
      return
    }

    if (button.dataset.lane === 'bitcoin') {
      paymentIndex += 1
      draw('bitcoin')
    }
  })

  draw(null)
}
