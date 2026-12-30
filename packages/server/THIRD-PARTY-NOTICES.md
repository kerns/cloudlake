# Third-party notices: @cloudlake/server

Cloudlake's original work is [MIT-licensed](LICENSE). The following work belongs
to its authors and retains its own terms. Keep this file and the licence texts
for the parts you distribute.

## Engine and Worker

- **[Liberty](https://github.com/getliberty/liberty/tree/608f9ac2004ec728f65f3e30b08077619b6ca6a6)**,
  copyright 2026 Tijmen Hammer, [MIT](engine/vendor/LICENSE). Cloudlake includes
  six adapted crates, parts of the Rust bridge and a Worker informed by Liberty's
  design. [Files, upstream revision and changes](engine/vendor/README.md).
- **Sanity.io** published [@sanity/mutator 6.26.0](https://www.npmjs.com/package/@sanity/mutator/v/6.26.0)
  under MIT. Liberty translated parts of its patch engine into Rust.
- **Google Inc., the Diff Match Patch contributors and Espen Hovlandsdal**.
  Liberty's Rust port uses [@sanity/diff-match-patch 3.2.1](https://github.com/sanity-io/diff-match-patch)
  under Apache-2.0. Keep the [authors](engine/vendor/liberty-mutate/AUTHORS)
  and [licences and changes for both ports](engine/vendor/liberty-mutate/THIRD-PARTY-NOTICES).
- **Rust contributors**. [Registry sources and notices](engine/LICENSES.txt)
  cover the [locked dependency set](engine/Cargo.lock), including wasm-bindgen
  and packages for other targets. The engine is distributed as WebAssembly
  with generated JavaScript and declarations in `src/engine/`.
- **Wolt and the BlurHash contributors** published the
  [BlurHash algorithm](https://github.com/woltapp/blurhash) used for image
  placeholders in `src/media/pixels.ts`.

## Dashboard and typography

The built dashboard includes `public/ui/dashboard/LICENSES.md`. It credits
React, Base UI, Floating UI, TanStack, Phosphor, Lucide (including Feather by
Cole Bemis), Sonner, next-themes, cn, clsx and class-variance-authority, among
others. It includes the copied shadcn/ui components' MIT notice (copyright 2023
shadcn), Tailwind CSS and tw-animate-css notices, and font licences. Cloudlake
adjusts Sonner's style injection at build time and serves its styles as CSS.

[Inter](https://github.com/rsms/inter) by the Inter Project Authors and
[JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) by the JetBrains
Mono Project Authors are distributed via [Fontsource](https://fontsource.org/).
Keep [Inter's OFL](public/ui/fonts/inter-OFL.txt) and
[JetBrains Mono's OFL](public/ui/fonts/jetbrains-mono-OFL.txt) with the fonts.

Sanity and Cloudflare names identify the software and platform involved.
Cloudlake is independent of both companies. All marks belong to their owners.
