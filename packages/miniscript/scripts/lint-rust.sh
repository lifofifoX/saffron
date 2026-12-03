#!/bin/sh
# Runs Rust formatting and clippy lints for both the native test target and wasm32.
set -eu

cd "$(dirname "$0")/.."
. ./scripts/wasm-env.sh

cd rust
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo clippy --target wasm32-unknown-unknown --lib -- -D warnings
