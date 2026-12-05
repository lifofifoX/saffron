// Pages and the service worker answer only their own build: an extension rebuilt in place keeps
// running its old service worker until it is reloaded. Kept in its own module so a page's first
// script doesn't pull the operation metadata Sets from `operations.ts`.
export const messageVersion = import.meta.env.SAFFRON_BUILD
