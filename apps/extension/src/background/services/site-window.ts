import type { ReviewPlace } from './stale-review'

// A site's window can't review again: what it showed stands or falls, and only the site can ask
// once more.
export const askSiteAgain = 'Reject this request, then ask the site again.'

export const siteWindow: ReviewPlace = { drop: async () => undefined, again: askSiteAgain }
