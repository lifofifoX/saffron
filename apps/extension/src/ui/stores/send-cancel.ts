import { perform } from './app'
import { goBack } from './navigation'

// Cancels the send under review and goes back to the step before it, as Review's Back and Cancel
// do, and Back on the page that stands in for a Review whose code failed to load.
export async function cancelSend(): Promise<void> {
  await perform('send.cancel', null)
  goBack()
}
