import { effect } from '@preact/signals'
import { screenStack } from './navigation'
import { draftsFor, sendDrafts } from './send-draft'
import { serverDraft } from './server-draft'

// A draft lasts as long as its screen is on the stack: leaving a Send screen drops its draft, so
// opening Send again starts empty, and leaving Settings drops the servers typed there.
export function watchDrafts(): () => void {
  return effect(() => {
    const stack = screenStack.value
    const drafts = draftsFor(stack)

    if (Object.keys(drafts).length !== Object.keys(sendDrafts.value).length) {
      sendDrafts.value = drafts
    }

    if (serverDraft.value && !stack.some((screen) => screen.name === 'settings')) {
      serverDraft.value = null
    }
  })
}
