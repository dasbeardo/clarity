#!/bin/sh
# No Cargo dependencies. Build the voice independently from the effects kernel.
set -eu
cd "$(dirname "$0")"
out=../src/engine/wire/wire.wasm
rustc --edition 2021 --crate-type cdylib --target wasm32-unknown-unknown \
  -O -C panic=abort -C strip=symbols -C link-arg=-zstack-size=65536 \
  -C link-arg=--initial-memory=327680 -C link-arg=--max-memory=327680 \
  wire.rs -o "$out"
chmod 644 "$out"
