import { relativeValueMask } from '@saffron/core'

// The engine's limits (rust/src/keys.rs and timelocks.rs), for forms that check before compiling.
// Tests hold them to the engine.
export const maximumWalletKeys = 20
export const maximumRelativeBlocks = relativeValueMask

// Wallet key-name limit kept here so UI modules can import it without pulling in full backup code.
export const maximumKeyNameLength = 20
