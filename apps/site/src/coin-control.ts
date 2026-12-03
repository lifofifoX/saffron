import { formatBitcoin, shortAddress } from './format'
import { icon } from './icons'
import { sampleWallets } from './sample/wallets'

// The sample wallet's coins as an interactive list with live spendable balance: pressing a coin
// locks or unlocks it.
export function mountCoinControl(place: HTMLElement) {
  const coins = sampleWallets().savings.coins.map((coin, index) => ({
    ...coin,
    locked: index === 0,
  }))

  const draw = () => {
    const spendable = coins.filter((coin) => !coin.locked).reduce((sum, coin) => sum + coin.sats, 0)
    const lockedCount = coins.filter((coin) => coin.locked).length
    const status =
      lockedCount === 0
        ? 'All spendable'
        : lockedCount === coins.length
          ? 'All locked'
          : `${lockedCount} locked`

    place.innerHTML = `
      <div class="coins-head">
        <span><b>${formatBitcoin(spendable)} BTC</b> spendable</span>
        <span class="coins-status">${status}</span>
      </div>
      <ul class="coins-rows">
        ${coins
          .map(
            (coin, index) => `
              <li>
                <button type="button" class="coin-button ${coin.locked ? 'is-locked' : ''}" data-index="${index}" aria-pressed="${coin.locked}">
                  <span class="tile tile-small bitcoin">${icon('bitcoin', 15)}</span>
                  <span class="coin-address">
                    <code class="coin-code">${shortAddress(coin.address)}</code>
                    ${coin.locked ? `<span class="lock-pill">${icon('lock', 11)}Locked</span>` : ''}
                  </span>
                  <span class="coin-amount">${formatBitcoin(coin.sats)}<small> BTC</small></span>
                </button>
              </li>`,
          )
          .join('')}
      </ul>
      <div class="coins-foot">Locked coins stay out of automatic sends.</div>`
  }

  place.addEventListener('click', (event) => {
    const button =
      event.target instanceof Element
        ? event.target.closest<HTMLButtonElement>('.coin-button')
        : null

    if (!button) return

    const coin = coins[Number(button.dataset.index)]

    if (!coin) return

    coin.locked = !coin.locked
    draw()
  })

  draw()
}
