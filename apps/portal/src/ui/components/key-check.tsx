import { useState } from 'preact/hooks'
import { cardDismissed, dismissCard } from '../../events/dismissed-cards'

// Nothing on the page shows who added a key, so cosigners match addresses across their own wallets
// before funding.
export const keyCheckHint =
  "Match these addresses with your cosigners' wallets to confirm no key was swapped."

type KeyCheck = { done: boolean; finish: () => void }

// Whether this account said it checked keys and addresses at setup. What the chain shows can't
// answer for it: anyone can send the wallet a coin.
export function useKeyCheck(me: string): KeyCheck {
  const [finished, setFinished] = useState(false)

  return {
    done: finished || cardDismissed('key-check', me),
    finish: () => {
      dismissCard('key-check', me)
      setFinished(true)
    },
  }
}
