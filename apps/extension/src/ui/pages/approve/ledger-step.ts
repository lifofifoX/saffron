import { useState } from 'preact/hooks'

export const signOnLedgerLabel = 'Sign on Ledger'

// What the Ledger is doing while a Ledger wallet's request signs in the window.
export function useLedgerStep() {
  const [step, setStep] = useState<string | null>(null)

  async function signing<Result>(sign: (show: (step: string) => void) => Promise<Result>) {
    try {
      return await sign(setStep)
    } finally {
      setStep(null)
    }
  }

  return { step, signing }
}
