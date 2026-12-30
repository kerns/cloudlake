# Builds the engine to WebAssembly. Runs with no credentials and no home
# folder: only engine/ is copied in, and only the finished .wasm/.js come out.
FROM rust:1.100.1-slim-trixie AS tools
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends binaryen >/dev/null \
 && rustup target add wasm32-unknown-unknown \
 && cargo install --locked --quiet wasm-bindgen-cli --version 0.2.130

FROM tools AS build
WORKDIR /engine
COPY . .
ENV RUSTFLAGS="-C link-arg=-zstack-size=4194304 -C target-feature=+bulk-memory,+nontrapping-fptoint,+sign-ext,+mutable-globals"
RUN cargo build --release --target wasm32-unknown-unknown \
 && mkdir -p /out \
 && wasm-bindgen --target web --omit-default-module-path --experimental-reset-state-function --out-dir /out --out-name engine \
      target/wasm32-unknown-unknown/release/cloudlake_engine.wasm \
 && wasm-opt -O3 --enable-bulk-memory --enable-nontrapping-float-to-int --enable-sign-ext \
      --enable-mutable-globals --enable-reference-types --enable-multivalue \
      -o /out/engine_bg.wasm /out/engine_bg.wasm \
 && cp Cargo.lock /out/Cargo.lock

FROM scratch AS out
COPY --from=build /out /
