# Vendored crates

These six crates are copied from [Liberty](https://github.com/getliberty/liberty/tree/608f9ac2004ec728f65f3e30b08077619b6ca6a6)
at commit `608f9ac2004ec728f65f3e30b08077619b6ca6a6`, under the MIT licence in
[LICENSE](LICENSE). Most tests, the benches and the
development dependencies were left out, and `Cargo.toml` files trimmed to match.

Changes to their source, each marked `Cloudlake:` in a comment:

- `liberty-groq/src/eval/nodes/window.rs`: slice bounds past `usize::MAX` are
  clamped. On a 32-bit target (WebAssembly) `[0..-1]` recursed for ever.

- `liberty-mutate/src/release/state.rs`: a scheduled release may be scheduled
  again for another time.

- `liberty-groq/src/eval/join/ask.rs` (new), with small hooks in
  `eval/join/{mod,scan}.rs`, `eval/pushdown/{mod,constraints}.rs`,
  `ir/probe.rs`, `lower/hoist/probe.rs` and `source/scan.rs`: a subquery that
  joins on `^` asks SQLite for its documents by key instead of reading the
  whole dataset into memory once.
- `liberty-groq/src/pipe/recall.rs` (new), with small hooks in
  `pipe/{mod,order}.rs`, `eval/stream.rs` and `eval/nodes/{window,position}.rs`:
  sorting stored documents keeps their keys and ids, not their content.
- `liberty-groq/src/functions/global/func.rs`: `count(*[…])` may be answered by
  the source. `eval/join/state.rs`: a large join domain is held by id.

The six crates are `liberty-core`, `liberty-groq`, `liberty-mendoza`,
`liberty-mutate`, `liberty-value` and `liberty-wire`. The bridge in
`engine/src/{commit,fail,parse,release}.rs` also adapts Liberty code. The
source comments identify the upstream files.

The mutation crate carries MIT and Apache-2.0 ports. Keep its
[porting notes and licences](liberty-mutate/THIRD-PARTY-NOTICES) and
[Diff Match Patch contributor list](liberty-mutate/AUTHORS) with it.
