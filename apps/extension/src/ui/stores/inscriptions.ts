import { computed } from '@preact/signals'
import { carriedCollections } from '../../shared/collection-value'
import { type ListedInscriptions, listInscriptions } from '../format/listed-inscriptions'
import { inscriptionAddressesSetting, primaryOrdinalsAddress, snapshot } from './app'
import { collections } from './collections'

const nothingListed: ListedInscriptions = { inscriptions: [], elsewhere: 0, beyond: 0 }

// The inscriptions Home lists of the wallet shown: those on its primary ordinals address, or
// every one once Settings says so.
export const listedInscriptions = computed(() => {
  const current = snapshot.value

  if (!current) return nothingListed

  return listInscriptions(current, primaryOrdinalsAddress.value, inscriptionAddressesSetting.value)
})

// The collections of the inscriptions listed, counted and valued for those alone.
export const listedCollections = computed(() => {
  const { inscriptions, elsewhere } = listedInscriptions.value

  return elsewhere > 0 ? carriedCollections(collections.value, inscriptions) : collections.value
})
