import {
  amountLeaving,
  feeRateOf,
  inputsLeaving,
  isPending,
  outpointOf,
  type TransactionPlan,
} from '@saffron/core'
import type { BumpPreview, RecipientCheck, SendPreview } from '../../shared/wallet-types'
import type { InscriptionNamer } from './inscription-names'
import { type PathChoice, summarizePath } from './spend-paths'

// A cancel may pay only its change. Review then checks and displays its first output.
export function reviewedRecipients(plan: TransactionPlan, bump: BumpPreview | null) {
  const paid = plan.outputs.filter((output) => output.kind !== 'change')
  return paid.length === 0 && bump ? plan.outputs.slice(0, 1) : paid
}

// The send as the plan has it. Its recipient check comes from the wallet's addresses and history.
export function toSendPreview(
  planId: string,
  plan: TransactionPlan,
  {
    choice,
    picked,
    bump,
  }: { choice: PathChoice | null; picked: boolean; bump: BumpPreview | null },
  recipientCheck: (recipient: string) => RecipientCheck,
  named: InscriptionNamer,
): Omit<SendPreview, 'needsRecipientCheck'> {
  const recipientOutput = reviewedRecipients(plan, bump)[0]

  if (!recipientOutput) throw new Error('This transaction has no recipient')

  const check = recipientCheck(recipientOutput.address)
  const ownOutputs = new Set(
    plan.outputs.flatMap((output, position) => {
      if (output.kind === 'change') return []

      const own = output === recipientOutput ? check : recipientCheck(output.address)

      return own.kind === 'own' ? [position] : []
    }),
  )

  const leaving = inputsLeaving(plan, ownOutputs)

  return {
    planId,
    kind: recipientOutput.kind === 'inscription' ? 'inscription' : 'bitcoin',
    picked,
    recipient: recipientOutput.address,
    amount: recipientOutput.value.toString(),
    fee: plan.fee.toString(),
    feeRate: feeRateOf(plan),
    virtualSize: plan.virtualSize,
    leaving: amountLeaving(plan, ownOutputs).toString(),
    spendPath: choice ? summarizePath(choice.path) : null,
    inputs: plan.inputs.map((input, position) => ({
      outpoint: outpointOf(input),
      inscriptions: input.inscriptions.map(named),
      inscriptionCount: input.inscriptionCount,
      pendingLeaves: isPending(input) && leaving.has(position),
    })),
    outputs: plan.outputs.map((output, position) => ({
      address: output.address,
      value: output.value.toString(),
      kind: output.kind,
      own: ownOutputs.has(position),
    })),
    warnings: plan.warnings.map((warning) => ({
      outpoint: warning.outpoint,
      inscriptionCount: plan.inputs[warning.inputIndex]?.inscriptionCount ?? 0,
      outcome: warning.outcome,
    })),
    recipientCheck: check,
    bump,
  }
}
