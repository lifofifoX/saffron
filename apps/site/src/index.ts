import { mountAddresses } from './addresses'
import { present } from './checks'
import { mountCoinControl } from './coin-control'
import { mountGallery } from './gallery'
import { mountPolicyPicker } from './policy-picker'
import { mountPopup } from './popup/mount'
import { mountPortal } from './portal'

function place(id: string): HTMLElement {
  return present(document.getElementById(id), `#${id}`)
}

const walletRoot = place('wallet')
const popup = mountPopup(walletRoot, 'savings')

mountPolicyPicker({
  kinds: place('kinds'),
  select: present(document.querySelector<HTMLSelectElement>('select#kind'), 'select#kind'),
  summary: place('policy-summary'),
  policy: place('policy'),
  paths: place('paths'),
})
mountPortal(place('portal-hub'))
mountGallery(place('gallery'), place('inscription-metadata'), (index) => {
  popup.showInscription(index)
  walletRoot.scrollIntoView({ behavior: 'smooth', block: 'center' })
})
mountAddresses(place('lanes'))
mountCoinControl(place('coins'))
