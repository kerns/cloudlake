# Work on Cloudlake

```sh
npm ci
npm run dev        # API and Studio on https://….localhost:8443
npm run dev -- --example   # the demo website too, at https://example.localhost:8443
npm test           # everything; or: npm test -- types unit groq api browser
npx cloudlake …    # the command line of this checkout
npm run test:deployed -- <name>   # the API and browser tests against a Cloudlake that is online
```

The local Studio has to be built once, which `npm test` does by itself:
`npm ci --prefix examples/studio && npm run studio:build`.

On Linux, add `127.0.0.1 cloudlake-demo.localhost studio.localhost
example.localhost cms.localhost new-studio.localhost` to `/etc/hosts` if those names are not found.

The local certificate is self-made, so the browser warns once for each address.
`npm test` starts and stops its own server. The GROQ check downloads 340 MB the
first time. Browser tests need `npx playwright install chromium`. The image
tests run against a deployed copy only, because Cloudflare's local stand-in
does not crop.

The local server has AI switched on with a stand-in that only the tests start. For a real model, choose one in the dashboard, under AI; Workers AI runs at Cloudflare only.

To use this checkout from other folders, link it once: `npm link` in `packages/cli`. Then `npx cloudlake` works everywhere on this
computer and always runs the code as it is here. `npm unlink -g cloudlake` takes it away.

## When Sanity publishes something

Nothing to do. Every Monday GitHub tries the newest Studio, Vision, client, media browser and GROQ test suite with the tests of this repository
(`.github/workflows/newest.yml`), and commits nothing. When something no longer works the run fails, GitHub sends its usual email, and the page
of the run says in a few lines what is new and what broke. Cloudlakes and Studios in use keep the versions they have.

```sh
npm run test:newest                        # the same on this computer, then everything is put back
npm run test:newest -- --tag next          # the coming Studio, weeks ahead
npm run test:newest -- --keep              # leaves the new versions in place: the start of an upgrade
```

To upgrade, also raise the versions in `packages/cli/starter/package.json` and `PLUGINS` in `packages/cli/src/studio.mjs`, then run `npm test` and `npm run licenses:check`.

It does not see: changes at Sanity that come without a package, results no test looks at, image crops (they need Cloudflare), next-sanity, and other plugins.

## Where things are

| Package | |
| --- | --- |
| `packages/server` | `@kerns/cloudlake-server`: everything that runs at Cloudflare. It does not use the command line. |
| `packages/cli` | `cloudlake`: sets a server up at Cloudflare and looks after it. Depends on exactly its own version of the server. |
| `packages/studio-connect` | `@kerns/cloudlake-studio-connect`: goes into somebody's Studio. Depends on neither. `npm pack ./packages/studio-connect` makes an archive. |
| `packages/studio-ai` | `@kerns/cloudlake-studio-ai`: the AI menu for a Studio. `text.js` has no interface and its own unit tests. |

| In the server | |
| --- | --- |
| `src/` | The Worker and the Durable Objects, in TypeScript |
| `engine/` | Queries, edits and diffs, in Rust, compiled to `src/engine/engine.wasm`. Rebuild with `npm run engine:build` (needs Docker). |
| `dashboard/` | The dashboard at `/admin`: React, Tailwind and shadcn/ui. `npm run dashboard:build` puts it in `public/ui/dashboard`; the local server picks it up. `components/ui` is the kit as it came, changes to it are in `index.css`. |
| `public/` | Style and fonts of the sign-in page, and the built dashboard |
| `migrations/` | The D1 database. See [Changing what is stored](#changing-what-is-stored). |
| `connect/` | What goes into somebody's website or Studio, and the prompt for their coding agent |

| Elsewhere | |
| --- | --- |
| `packages/cli/src` | One file for each command or two. `lakes.mjs` finds the Cloudlakes, `places.mjs` knows a checkout from an installed copy. |
| `packages/cli/starter` | The Studio that `cloudlake studio` makes |
| `packages/cli/project` | What is around the demo website and its Studio in somebody's folder, with the `npm run dev` for both |
| `examples/` | The demo Studio and website, with lockfiles of their own. `cloudlake demo` copies them; `npm pack` puts them in the command line's package (`scripts/pack-examples.mjs`). |
| `tests/` | `unit`, `api` and `browser` as named, `engine` is the engine by itself: the GROQ suite, random questions and benchmarks |
| `scripts/` | The local server, the tests, and the depth charts of the demo website (`draw-charts.mjs`) |
| [DECISIONS.md](../DECISIONS.md) | What was chosen, and why |
| [STATUS.md](../STATUS.md) | What works, what is next, known problems |

## Changing what is stored

People have content in released versions, so what was released stays as it is, and a change is added after it. A unit test holds the files of D1 to that.

- **D1** (people, tokens, settings): a new file in `packages/server/migrations/`. Wrangler runs each once, before the new server is online. For a minute the
  old server works with the changed database, and so do older copies of the command line, so only add tables and columns, with a default. Never rebuild
  `projects` or `users`: dropping the old table deletes everything that refers to it.
- **Datasets** (documents, history, webhook messages): a new step at the end of `STEPS` in `src/dataset.ts`. A dataset takes the steps it has not had when it wakes up, all or
  none. An older server answers 503 for it from then on, and its scheduled releases and webhooks wait.
- **The log** holds a week, so a new version can drop its table and make another.
- **Durable Object classes**: a new entry in `migrations` in `wrangler.jsonc`.

With the first step that changes a dataset, add a test that starts the previous version from npm, fills it and continues with the new one.

## Versions

The four packages always have the same version, also in the command line's dependency on
the server and in the starter's on the plugin. Before sharing a build, run the
[licence and packaging checks](licensing.md); they check that too.

To publish a version, sign in with `npm login` and publish the command last, because it depends on the others:

```sh
npm publish ./packages/server
npm publish ./packages/studio-connect
npm publish ./packages/studio-ai
npm publish ./packages/cli
```

To rename the product, change `PRODUCT` in `packages/server/src/env.ts` and the names in
`wrangler.jsonc` and the `package.json` files.
