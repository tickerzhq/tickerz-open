#!/usr/bin/env bash
# Builds the wasm verifier tickerz serves (src/lib/receipt/tls/ in tickerz) and prints its SHA-256. rustc is pinned
# (rust-toolchain.toml), the crates are locked (Cargo.lock), wasm-bindgen-cli must be 0.2.131 (the crate's
# wasm-bindgen), clang must be 18.1.3, and every path the compiler would write into the binary is mapped to a fixed
# name, so the same source gives the same bytes with those tools. wasm-verifier.yml runs this on every change and attests the result.
#
# Usage: verifier/build.sh [out dir]   (default verifier/pkg)
set -euo pipefail
# The out dir is read from where the caller stands, before moving into the crate.
OUT=$(realpath -m "${1:-$(dirname "$0")/pkg}")
cd "$(dirname "$0")"
[ "$(wasm-bindgen --version)" = "wasm-bindgen 0.2.131" ] || { echo "needs wasm-bindgen-cli 0.2.131" >&2; exit 1; }
# Some crates compile C for wasm32 with clang, and its version changes the code (clang 21 gave other bytes than 18).
# Ubuntu 24.04's clang 18.1.3 is the one the published hashes come from.
export CC_wasm32_unknown_unknown=clang
clang --version | head -1 | grep -q "clang version 18.1.3" || { echo "needs clang 18.1.3 (Ubuntu 24.04), found: $(clang --version | head -1)" >&2; exit 1; }
cargo test --release --locked
CARGO_HOME=${CARGO_HOME:-$HOME/.cargo}
export RUSTFLAGS="--remap-path-prefix=$CARGO_HOME=/cargo --remap-path-prefix=$PWD=/verifier --remap-path-prefix=$(rustc --print sysroot)=/rustc"
cargo build --release --locked --target wasm32-unknown-unknown
wasm-bindgen --target web --out-name zktls --out-dir "$OUT" target/wasm32-unknown-unknown/release/tickerz_zktls_verify.wasm
# The generated files turn the linters off; tickerz does not allow that (its scripts/floor-guard.mts).
sed -i "/^\/\* tslint:disable \*\/$/d;/^\/\* eslint-disable \*\/$/d" "$OUT/zktls.d.ts" "$OUT/zktls.js"
rm -f "$OUT/package.json" "$OUT/zktls_bg.wasm.d.ts" "$OUT/.gitignore"
cd "$OUT" && sha256sum zktls_bg.wasm zktls.js zktls.d.ts
