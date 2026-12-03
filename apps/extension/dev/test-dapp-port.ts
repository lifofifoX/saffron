// Where Vite serves the test dApp (vite.config.ts) and the tests open it (e2e/local-services.ts).
// It is apart from the tests' other services, which the Vite config can't import: they reach the
// packages' sources, and Vite leaves a config's packages to Node, which can't load those.
export const testDappPort = 5175
