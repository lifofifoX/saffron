import { present } from './checks'
import { formatSats } from './format'
import { inscriptions, picture } from './sample/inscriptions'

// The inscription gallery with a live metadata bar: clicking or hovering a tile reads its real
// number and postage in SATS, and Inspect opens it inside the hero popup.
export function mountGallery(
  gallery: HTMLElement,
  metadataBar: HTMLElement,
  onInspect: (index: number) => void,
) {
  let selected = 0

  const drawMetadata = () => {
    const inscription = present(inscriptions[selected], 'inscription')

    metadataBar.innerHTML = `
      <span class="inscription-metadata-main">
        <span class="inscription-dot"></span>
        <b>#${inscription.number.toLocaleString('en-US')}</b>
        <span class="inscription-separator">·</span>
        <span class="inscription-sats">${formatSats(inscription.sats)}</span>
      </span>
      <button type="button" class="inscription-open" data-open="${selected}">Inspect ↗</button>`
  }

  const select = (index: number) => {
    selected = index

    for (const button of gallery.querySelectorAll<HTMLButtonElement>('.gallery-tile')) {
      button.setAttribute('aria-pressed', String(Number(button.dataset.index) === selected))
    }

    drawMetadata()
  }

  gallery.innerHTML = inscriptions
    .map(
      (inscription, index) => `
        <button type="button" class="gallery-tile" data-index="${index}" aria-pressed="${index === selected}" aria-label="Inscription #${inscription.number}">
          ${picture(inscription)}
        </button>`,
    )
    .join('')

  gallery.addEventListener('click', (event) => {
    const button =
      event.target instanceof Element
        ? event.target.closest<HTMLButtonElement>('.gallery-tile')
        : null

    if (button) select(Number(button.dataset.index))
  })

  gallery.addEventListener('pointerover', (event) => {
    const button =
      event.target instanceof Element
        ? event.target.closest<HTMLButtonElement>('.gallery-tile')
        : null

    if (button && Number(button.dataset.index) !== selected) select(Number(button.dataset.index))
  })

  metadataBar.addEventListener('click', (event) => {
    const button =
      event.target instanceof Element
        ? event.target.closest<HTMLButtonElement>('.inscription-open')
        : null

    if (!button) return

    onInspect(Number(button.dataset.open))
  })

  drawMetadata()
}
