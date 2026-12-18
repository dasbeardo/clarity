#!/bin/sh
# Rebuild the checked-in DSP without an Emscripten runtime or a network fetch.
set -eu
cd "$(dirname "$0")"

linker=${WASM_LD:-wasm-ld}
if ! command -v "$linker" >/dev/null; then
    host=$(rustc -vV | sed -n 's/^host: //p')
    linker="$(rustc --print sysroot)/lib/rustlib/$host/bin/gcc-ld/wasm-ld"
fi

object=$(mktemp)
trap 'rm -f "$object"' EXIT
"${CLANG:-clang}" --target=wasm32 -std=c99 -O3 -ffreestanding -nostdlib -ffp-contract=off -c voice.c -o "$object"
"$linker" --no-entry --strip-all --export-memory --export=boot --export=render \
  --initial-memory=65536 --max-memory=65536 -z stack-size=8192 \
  "$object" -o ../../src/engine/h1/voices.wasm
chmod 644 ../../src/engine/h1/voices.wasm
