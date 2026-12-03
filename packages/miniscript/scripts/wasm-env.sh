# secp256k1 is C, so WebAssembly builds and clippy need a clang that targets wasm32. Apple's doesn't.
if [ -z "${CC_wasm32_unknown_unknown:-}" ] && command -v brew >/dev/null; then
  llvm=$(brew --prefix llvm 2>/dev/null || true)
  if [ -n "$llvm" ] && [ -x "$llvm/bin/clang" ] && [ -x "$llvm/bin/llvm-ar" ]; then
    export CC_wasm32_unknown_unknown="$llvm/bin/clang"
    export AR_wasm32_unknown_unknown="${AR_wasm32_unknown_unknown:-$llvm/bin/llvm-ar}"
  fi
fi
