import { effect } from '@preact/signals'
import { screenStack } from './navigation'
import { draftsFor, sendDrafts } from './send-draft'
import { serverDraft } from './server-draft'

// A draft lasts as long as its screen is on the stack: leaving a Send screen drops its draft, so
// opening Send again starts empty, and leaving Settings drops the servers typed there. Draft
// signals are peeked so typing in a form never re-runs stack cleanup.
export function watchDrafts(): () => void {
  return effect(() => {
    const stack = screenStack.value
    const currentDrafts = sendDrafts.peek()
    const drafts = draftsFor(stack, currentDrafts)

    if (Object.keys(drafts).length !== Object.keys(currentDrafts).length) {
      sendDrafts.value = drafts
    }

    if (serverDraft.peek() && !stack.some((screen) => screen.name === 'settings')) {
      serverDraft.value = null
    }
  })
}
