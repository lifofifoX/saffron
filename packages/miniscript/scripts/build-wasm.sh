#!/bin/sh
# Builds the engine to wasm/: Rust (pinned in rust/rust-toolchain.toml), then wasm-bindgen glue.
set -eu

cd "$(dirname "$0")/.."

bindgen_version=$(sed -n 's/^wasm-bindgen = "=\(.*\)"/\1/p' rust/Cargo.toml)

if [ "$(wasm-bindgen --version 2>/dev/null)" != "wasm-bindgen $bindgen_version" ]; then
  echo "Needs wasm-bindgen $bindgen_version: cargo install wasm-bindgen-cli --version $bindgen_version --locked" >&2
  exit 1
fi

. ./scripts/wasm-env.sh

(cd rust && cargo build --release --target wasm32-unknown-unknown --quiet)

# Built aside and renamed in whole: two builds can run at once (pnpm -r), and the glue is added to
# below.
mkdir -p wasm
built=$(mktemp -d wasm/.build.XXXXXX)
trap 'rm -rf "$built"' EXIT
trap 'exit 1' INT TERM HUP

wasm-bindgen \
  --target web \
  --omit-default-module-path \
  --remove-name-section \
  --remove-producers-section \
  --out-dir "$built" \
  rust/target/wasm32-unknown-unknown/release/saffron_miniscript.wasm

# The glue keeps one instance for good, and a trap leaves that instance's memory as it was
# mid-call. This lets src/engine.ts drop it and make another.
printf '\nexport function dropInstance() {\n    wasm = undefined;\n}\n' >> "$built/saffron_miniscript.js"
printf '\nexport function dropInstance(): void;\n' >> "$built/saffron_miniscript.d.ts"

for file in "$built"/*; do
  mv -f "$file" "wasm/$(basename "$file")"
done
