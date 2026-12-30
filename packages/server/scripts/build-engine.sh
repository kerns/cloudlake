#!/bin/sh
# Compiles engine/ to WebAssembly in a container without credentials, a home
# folder or (while compiling) anything but engine/ itself. The result is
# committed in src/engine/, so only people who change the engine need Docker.
set -eu
cd "$(dirname "$0")/.."
out=$(mktemp -d)
docker build --target out --output "type=local,dest=$out" -f engine/build.Dockerfile engine
cp "$out/engine_bg.wasm" src/engine/engine.wasm
cp "$out/engine.js" src/engine/engine.js
cp "$out/engine.d.ts" src/engine/engine.d.ts
cp "$out/Cargo.lock" engine/Cargo.lock
rm -rf "$out"
ls -l src/engine/engine.wasm
gzip -9 -c src/engine/engine.wasm | wc -c
