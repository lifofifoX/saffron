## Summary

<!-- What changed and why. -->

## Checks

- [ ] `pnpm lint` and `pnpm lint:rust`
- [ ] `pnpm typecheck`
- [ ] `pnpm test`
- [ ] `pnpm build` (and `pnpm --filter @saffron/portal build` when portal or shared packages changed)
- [ ] `pnpm test:e2e` / `pnpm test:core` / `pnpm test:ledger` (when relevant)

## Review checklist

- [ ] Safety rules preserved (funds, review fidelity, inscription protection, address reuse, balance accuracy, key secrecy) and everything else fails fast without new fallbacks or retries (`docs/engineering.md`, `## Philosophy`).
- [ ] One home for each rule, constant, format and type; imported, not copied (`docs/engineering.md`, `## Where knowledge lives`).
- [ ] Any bug fix includes a regression test that fails against the old code.
- [ ] Docs updated in the same change (`docs/architecture.md`, `docs/engineering.md`, `docs/roadmap.md`, provider/portal docs as applicable).
- [ ] If the snapshot shape or meaning changed, `snapshotFormat` in `apps/extension/src/shared/wallet-types.ts` was bumped.
- [ ] No code copied from other wallets; no secrets or local files (`.keys/`, `.dev.vars`, etc.) committed.
