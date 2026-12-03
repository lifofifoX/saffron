import type { InscriptionCoin } from '../spend/new-proposal'

// A coin in the proposal form's picker, by its first inscription's whole ID: anyone can send the
// wallet an inscription whose ID starts like one it holds.
export function inscriptionCoinLabel({
  inscriptionId,
  inscriptionCount,
}: Pick<InscriptionCoin, 'inscriptionId' | 'inscriptionCount'>): string {
  const more = inscriptionCount - 1

  return more > 0 ? `${inscriptionId} and ${more.toLocaleString('en-US')} more` : inscriptionId
}
