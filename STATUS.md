# Status

Read this first when resuming. Last changed 2027-01-01.

Public on GitHub since 31 December 2026. The packages are on npm, and no Cloudlake of the project's own is online.

## Works

| Check | Result |
| --- | --- |
| GROQ test suite, inside a Durable Object | 10,578 of 10,578 |
| Random questions, with and without SQL narrowing | no difference in 20,000 per run |
| Unit and API tests, local | 273 pass; 24 image tests need a deployed copy (DECISIONS 16) |
| Browser tests, local | 45 of 45 |
| Unit, API and image tests against Cloudflare, 30 December | 203 pass, 14 skipped: they need a receiver on the same computer or a second address |
| Browser tests against Cloudflare, 30 December | 31 pass, 1 skipped: it needs a second address for the Studio |
| AI with a real model (Gemma 4 on Workers AI), 30 December | proposals, drafts, edits, a picture and a text of 9,400 characters, in a new Studio at Cloudflare |
| The choice of the AI model, on Cloudflare, 1 January | Gemma 4 is tried and kept; a model that does not exist and made-up keys are refused by Cloudflare, Anthropic and OpenAI themselves, and nothing changes |
| All local tests on Linux, by the GitHub workflow | pass |
| Studio 7.2.0-next.104, 31 December (`npm run test:newest -- --tag next`) | all 41 browser tests, Tasks included |
| `create` in a terminal, with a Studio and AI, on Cloudflare, 31 December | under two minutes; stopped halfway with content in the EU, it went on |
| `create --demo`, and `demo` on a Cloudlake that exists, stopped halfway and started again, on Cloudflare, 31 December | 1 min 39 s and 1 min; Preview in the published Studio, typing shown after 0.8 s, search through CORS; `remove` took all of it away |
| `create` with Clack's questions, on Cloudflare, 1 January | demo with website and Studio online in about two minutes; only a Studio, stopped halfway and continued, and put online from the menu; only the server with `--json`; `demo` afterwards; `npm run dev` with its port taken |
| The check whether an address is free, on domains with and without a wildcard record, 1 January | a website that is live only through the wildcard is refused, and so is a name with a record; a name where nothing responds is offered. |
| `create` with the demo at a domain of its own, on Cloudflare, 1 January | 3 min 20 s; three addresses with certificates; typing shown in Preview after 0.5 s, a visitor's open page changed 0.3 s after publishing; the addresses taken away, added again and deleted |
| The menus after setup and in `npm run dev`, on Cloudflare, 1 January | items stay with a tick; back to the setup when the port is taken; stopping frees both ports |
| The Studio online with the published website, 1 January | typing shown in Preview after 0.4 s, a visitor's open page changed 0.3 s after publishing |
| Studio inside Next.js 16.5 at `/studio`, and the same one with `cloudlake deploy`, 1 January | signing in, writing and publishing work |
| Plain http leads to https on the server, the Studio and the demo website, on Cloudflare, 1 January | pages, the API and the form that signs in; an edit was on the website after 0.2 to 2.1 s |
| The packed packages in an empty folder | install, bundle, `create` and `remove` |
| `packages/server` alone in a folder | installs and bundles |

Speed with 10,000 documents: `tests/engine/results/bench-local.json` and `bench-deployed.json`.

Beside the basics: live preview, scheduled documents, releases, the Live Content API, comments and tasks (DECISIONS 26 to 34), webhooks (41 to 46),
the dashboard at `/admin` (47 to 57), the live log (50 to 52), the command line (58 to 64, 68 to 70), AI for text fields and the choice of plugins (74 to 77, 103), setup (85 to 88, 93), the Studio online (94), the demo website (91), queries of the log in Vision (78), query plans and `cloudlake query` (79, 80), moving content in both directions.

Times measured on Cloudflare: typing shows in the preview after 0.1 to 0.4 seconds; a scheduled post comes out 0.1 to 0.3 seconds after its time; a webhook
arrives mostly 2.7 seconds after the edit, and 200 documents saved at once were all sent within 10; a line of the log shows 1.7 seconds after the last request.

Images on Cloudflare, asked from one Mac: a new crop takes 0.22 s (median), the same one again 13 ms from the cache. A list out of 10,000
documents for a visitor takes 0.29 s when it is new and 13 ms when it is cached.

## Things to know

- After the very first task in a dataset, other people have to reload the Studio
  once before they see tasks. Studio looks for the task dataset only when it loads.
- Nobody gets an email when they are mentioned or given a task.
- Next.js Cache Components: with next-sanity's default action an open page does not change after publishing. The action in docs/connecting.md does it.
- Not in the dashboard yet: passkeys, backups, bringing back a deleted dataset.
- The AI menu uses `document.unstable_fieldActions` of Studio; look at it with every new version. Its browser tests would notice.
- Vision runs with its AI buttons off, because they need Sanity's service.
- "Open in Vision" uses the address Vision writes for itself (DECISIONS 78); look at it with every new version. Its browser test would notice.
- Document history does not list "scheduled" as an event of the document; the release's own activity list does.
- For about 90 seconds after a deploy some requests still reach the old version. Wait before testing.

## Not tried

- AI with Anthropic and OpenAI themselves: the requests follow their documentation, and OpenAI's form is tested against a stand-in. A model is tried when it is chosen. A real key of either has not been used.
- Windows, and the command line on Linux; signing in to Cloudflare for the first time; an account without the paid plan, R2 or a workers.dev name.
- The copied prompt in a coding agent.
- The Deploy to Cloudflare button itself: it needs a public repository. That `packages/server` installs and bundles alone was checked.
- Safari itself, a real phone, a real screen reader. Chromium, WebKit and Firefox were.
- Many editors at once, long use, a busy site over a whole week.
- Regions other than automatic and `eu`.
- An import with more than a few hundred documents.
- The preview with frameworks other than Next.js and the example website.

## Known problems

- The page of a built Studio still opens a connection to `<name>.api.sanity.io` (a `preconnect` that Studio writes itself). Nothing is sent over it; its security
  policy stops the fonts and the script it asks Sanity's servers for.
- Queries with a token never come from the cache, also when they ask for published content. On a website with a private dataset that is nearly
  every request: next-sanity asks everything twice, and Next.js fetches linked pages ahead. Answering those from the cache, after checking the token, would help most.
- The edit log stores a new document about three times (mutation, forward and
  backward patch), so 10,000 new documents of 6 KB take 176 MB.
- Originals of deleted images stay in R2. There is no clean-up yet.
- Sorting or searching a whole large type reads all of it: 0.1 to 1.4 s at 10,000
  documents on Cloudflare.

## Next

1. Email for invitations and forgotten passwords. It needs a domain at Cloudflare.
2. Backups that run by themselves, and going back to an earlier moment.
3. Answers from the cache for queries with a token.
4. Remove unused originals from R2, once no old version needs them.
5. Shorten the edit log: keep snapshots, drop what is older than a chosen age.
6. Take the `preconnect` to Sanity out of built Studios again.

Still open: the questions in docs/licensing.md.

## How to resume

- `npm ci`, then `npm test` (docs/developing.md).
- Local server: `tests/support/start.sh`; stop it with `kill $(cat .cloudlake/dev.pid)`.
  API https://cloudlake-demo.localhost:8443, Studio https://studio.localhost:8443,
  example https://example.localhost:8443.
- `npm run test:deployed -- <name>` tests one that is online, with the login in `.cloudlake/deployed-login.json` (not committed).
  `npx cloudlake update -c <name>` updates it; `npx cloudlake demo -c <name>` adds the website and its Studio.
- Test copies, local and deployed, all sign in as `admin@example.com` / `123456789012`. Real ones must not.
- Several accounts on one Cloudflare login: set `CLOUDFLARE_ACCOUNT_ID`.
