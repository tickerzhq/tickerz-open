#!/usr/bin/env bash
# Builds pkg/tickerz_verify.wasm, the checker a web page runs, and prints its SHA-256. The compiler is pinned
# (rust-toolchain.toml), the crates are locked (Cargo.lock), and every path the compiler would write into the file is
# mapped to a fixed name, so the same source gives the same bytes. .github/workflows/rust-verify.yml builds it again on
# every change and compares.
#
# Usage: cli/rust/build.sh [out dir]   (default cli/rust/pkg)
set -euo pipefail
OUT=$(realpath -m "${1:-$(dirname "$0")/pkg}")
cd "$(dirname "$0")"
export RUSTFLAGS="--remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=/cargo --remap-path-prefix=$PWD=/verify --remap-path-prefix=$(rustc --print sysroot)=/rustc"
cargo build --release --locked --lib --target wasm32-unknown-unknown
mkdir -p "$OUT"
cp "${CARGO_TARGET_DIR:-target}/wasm32-unknown-unknown/release/tickerz_verify.wasm" "$OUT/"
cd "$OUT" && sha256sum tickerz_verify.wasm
