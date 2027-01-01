# Distributing Cloudlake

Reviewed 30 December 2026. This is a working checklist for anyone who distributes
Cloudlake or a Studio built with it. The checks below document the build and list open
questions. They do not certify legal compliance.

## What to keep

| Distribution | Keep with it |
| --- | --- |
| Source checkout | Root [MIT licence](../LICENSE), [credits](../THIRD-PARTY-NOTICES.md), original file headers, vendor notices, modifications, lockfiles, scripts and fonts' OFL files |
| `@kerns/cloudlake-server` tarball and the Worker | Its notices, engine notices and author list, dashboard licences and font licences. The WebAssembly is built from the source checkout. |
| `cloudlake` tarball | Its notices, starter licence and notice supplements |
| Dashboard | `/ui/dashboard/LICENSES.md` and both OFL files in `/ui/fonts/` |
| @kerns/cloudlake-studio-connect | Plugin README, MIT licence and original source. Studio and its client are peer dependencies installed separately. |
| @kerns/cloudlake-studio-ai | Plugin README, MIT licence and original source. It installs `@sanity/ui` and `@sanity/icons` (MIT) from npm. |
| Studio built through Cloudlake | `cloudlake-notices.txt`, the Vite inventory, required source and rebuild materials. An HTTP Link header points to the text file. |
| Example website | `/cloudlake-notices.txt`, `/fonts/inter-OFL.txt` and applicable component source |
| Connector or starter copied into another repository | Keep the connector header and starter LICENSE. Include the notice again with a minified bundle if the bundler strips it. |

The server, Studio and website are separate builds. Check each one you distribute,
including files served to browsers. Do not copy private application code, schemas,
configuration or credentials into public notices or source archives.

## Reproduce the review

Use a clean source checkout and the Node version required by package.json.
The commands below do not require a provider account. Installing dependencies
uses the package registries.

```sh
npm ci
npm ci --prefix packages/server/dashboard
npm ci --prefix examples/studio
npm ci --prefix examples/website
npm run dashboard:build
npm run studio:build
npm run build --prefix examples/website
npm run licenses:check
npm test -- types unit
```

- The root, dashboard, studio and example package-lock files record the resolved
  JavaScript inputs. They include build-only and platform-specific packages.
  The starter uses ranges. Review the installed versions after every fresh install.
- The dashboard uses Vite's licence report plus explicit CSS, font and copied
  component notices. The Studio uses Vite's module inventory. The example uses
  esbuild's input graph. Inspect non-JavaScript assets, embedded libraries,
  generated files and additional plugins separately.
- [Supplement records](../packages/cli/licenses/supplements.json) are version-specific.
  Where packages omit a licence file, the build uses a collected upstream
  text or an attributed MIT text based on the package declaration. Entries
  with `credit` identify metadata-based attributions. Confirm these against
  the upstream release. Review all new versions, copyright headers, NOTICE
  files and changes in licence terms. Missing text is reported in the build.
- The demo and starter use the official npm package and configuration
  settings. The separate plugin applies a Tasks compatibility transform during
  production compilation. Retain the Sanity notices in that output.
  The optional CLI deployment adds headers and notices beside the
  output. A custom Studio without a Vite inventory gets limited
  notices and a warning. Inspect that Studio's own dependency tree separately.
- Build the Rust engine with `npm run engine:build` using Docker. The toolchain
  and optimisation flags are in `packages/server/engine/build.Dockerfile`. Regenerate the
  registry inventory with `python3 packages/server/scripts/engine-licenses.py` (Python 3.11+
  and curl). It verifies crate archives against Cargo.lock and reads their
  notices without compiling them. Recheck the upstream copies in
  `packages/server/engine/licenses/` against the pinned revisions in the inventory when
  changing versions. Keep the Liberty and port notices separately.
- Inspect the actual `npm pack` tarball of each package and its file list. The four share one version
  and are released together, server first. Record the source
  revision, checksum and installed versions for each release. Provide a
  matching public source archive and stable link before public distribution.
  The npm packages by themselves are not a complete source checkout.

## Open release checks

1. **ExifReader.** The [exif-component package](https://www.npmjs.com/package/exif-component/v/1.0.1)
   declares MIT, but its parser expressly carries LGPL v3 or later. Treat the
   parser under those terms. The Studio notice includes the parser's CoffeeScript,
   compiled JavaScript, wrapper, Makefile, GPL and LGPL texts. Before sharing a
   combined build, provide the corresponding application materials needed to
   rebuild it with a modified library, and demonstrate that recipients can do
   so. The reviewed starter and demo load a separate
   `static/exif-component-*.js` module with a default export. In a local copy,
   save the wrapper as `index.js` and parser as `js/ExifReader.js`, edit the
   parser and run `esbuild index.js --bundle --platform=browser --format=esm --outfile=replacement.js`
   with esbuild 0.28.2. Substitute that file under the original module filename
   in your copy. Recheck module boundaries for other builds. Preserve the
   right to modify and debug those changes. See
   [LGPL v3 §4](https://opensource.org/license/lgpl-3-0). Do not rely on the
   package metadata alone.
2. **Stega.** Both browser builds include [@vercel/stega 1.1.0](https://www.npmjs.com/package/@vercel/stega/v/1.1.0).
   The reviewed npm archive names `src/index.ts` but only supplies minified
   JavaScript, declarations and documentation. Obtain the preferred editable
   source for that revision and tell recipients how to get it, or use a
   replacement with verifiable source and re-test preview. A link to that
   archive alone is insufficient. See [MPL §§3.1–3.3](https://www.mozilla.org/en-US/MPL/2.0/)
   and [Mozilla's JavaScript guidance](https://www.mozilla.org/en-US/MPL/2.0/FAQ/#minified-js).
3. **Hosted services and names.** Check actual agreements, account authority,
   migration history and public wording with counsel. Review the
   [general](https://www.sanity.io/legal/tos) and [Growth](https://www.sanity.io/legal/tos-growth)
   terms, especially §§1.3, 1.5, 2.1 and 9.4. Check [Cloudflare's trademark guidelines](https://www.cloudflare.com/trademark/)
   and clear the project name. Free distribution does not waive contract terms.
4. **Rights and release contents.** Verify contributor rights and the source of
   all examples. Inspect the intended Git history and package for secrets,
   identifiers and client material. Do not publish service credentials, export
   archives, proprietary fixtures or test logs. Keep the maintainer review
   separate from the public package.

For contributions, see [CONTRIBUTING.md](../CONTRIBUTING.md).
