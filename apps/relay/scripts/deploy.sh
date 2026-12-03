#!/bin/sh
# Builds the portal for mainnet and deploys it with the relay as one Worker. PORTAL_ORIGIN is the
# origin the Worker answers at, and the only site its sign-in accepts. Any arguments go on to
# wrangler deploy, such as --domain to attach a domain of the account's.
set -eu

: "${PORTAL_ORIGIN:?Set PORTAL_ORIGIN to the origin the Worker answers at, like https://portal.example.com}"

node -e 'const url = new URL(process.argv[1]); if (url.protocol !== "https:" || url.origin !== process.argv[1]) throw new Error(`PORTAL_ORIGIN must be an https origin, like https://${url.host}`)' "$PORTAL_ORIGIN"

pnpm --filter @saffron/portal build
pnpm exec wrangler deploy --var "PORTAL_ORIGIN:$PORTAL_ORIGIN" "$@"
