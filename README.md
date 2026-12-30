# Cloudlake

Cloudlake is an open-source content backend for websites that use Sanity Studio
and `@sanity/client`. It runs in your own Cloudflare® account. Editors keep their
schemas and editing tools. You run the database, media storage and access controls.

One installation serves one project with one or more datasets. The CLI creates
the infrastructure and the dashboard lets you invite editors, set permissions,
manage webhooks and see what the server is doing.

**Take your content with you.** Open **Datasets → Export** for a document
download or the command to save an archive with original media.
[Move between Cloudlake and Sanity](#move-content) in either direction.

**Pre-release.** The npm packages are private. Run the CLI from this checkout.
Use a test project and keep independent backups. Read the
[distribution checklist](docs/licensing.md) before sharing a build.

[Set up](#set-up) · [Move content](#move-content) · [Compatibility](#what-works) ·
[Licences and credits](#licences-and-credits)

Cloudlake is independent of Sanity and Cloudflare. Neither company sponsors,
endorses or supports it.

## How it works

```mermaid
flowchart TB
  editors([Editors]) --> studio["<b>Sanity Studio</b><br/>the editor, open source"]
  visitors([Visitors]) --> site["<b>Your website</b><br/>uses @sanity/client"]

  subgraph account["Your Cloudflare account"]
    worker["<b>Cloudlake</b>, a Worker<br/>checks who you are, answers requests, keeps a cache"]
    dataset[("<b>Dataset</b>, a Durable Object<br/>documents, drafts, history,<br/>schedules, the query engine")]
    people[("<b>D1</b><br/>people, roles, API tokens")]
    media[("<b>R2</b><br/>original images and files")]
    images["<b>Cloudflare Images</b><br/>resizes and crops"]
  end

  studio --> worker
  site --> worker
  worker --> dataset
  worker --> people
  worker --> media
  worker --> images
```

**When an editor types**, the Studio sends each small change to the Worker. The Worker asks D1 whether
this person may edit, and passes the change to the dataset. The dataset stores it, adds it to the
history, and tells everyone who has the same document open. The change is in a draft, so visitors
do not see it.

**When an editor publishes**, the draft replaces the published document in one step. Pages that listen
for changes update by themselves; others get the new version within ten seconds, when the cache
expires.

**When somebody visits the website**, the site asks a question in GROQ, Sanity's open query language.
For a public dataset, if the same question was answered before and nothing has been published since, the
answer comes from the cache. Otherwise the query engine works it out from the documents.

**Images** are stored once, as uploaded. The address says which size and crop is wanted, and the
result is made on the first request and then cached.

Each dataset is one small database with one process in front of it. That keeps things simple and
always consistent, and it is also the main limit: a dataset holds 10 GB and handles one write
at a time.

## What works

- Editing, drafts, publishing, history, and several people in one document
- Live preview of the website beside the editor, while you type
- Scheduled documents, and releases that publish many at once
- Comments and, in production builds with the optional Studio plugin, Tasks
- Websites that update by themselves (Live Content API)
- A dashboard for people, CORS origins, webhooks, API tokens, datasets and a live log
- A live log of what was asked, changed and sent, in the dashboard and the terminal
- Webhooks, with Sanity's filters, headers and signatures
- Images with size, crop, hotspot, format and quality; files; the media browser `sanity-plugin-media`
- AI, if you want it: proposals for titles, summaries, alternative texts and drafts, with a model and key of your own
- GROQ: all 10,578 cases of the public GROQ test suite pass
- Administrators, editors, viewers, API tokens, public and private datasets
- Import and export in Sanity's standard format

**What does not:** GraphQL, Functions, content variants, Media Library, Canvas, Sanity's own Dashboard,
Sanity's own AI (Assist, Agent Actions), email, signing in with Google, GitHub or SAML, custom roles, and several projects on one
server (make several servers). The Studio is told these are off, or gets a clear error.

## Set up

Use Node.js 22.19 or newer. For a deployment you need a Cloudflare account with
Workers Paid and R2 enabled. Cloudlake has no licence fee. Your provider bills you
for its services. Check [usage and costs](docs/running.md#costs) before creating resources.

From the root of this checkout, install the locked dependencies and run the local CLI.
Until the packages are on npm, `npx cloudlake` works inside this checkout only.
The create command provisions resources in the account you select. For development
without a deployment, see [the local guide](docs/developing.md).

```sh
npm ci
npx cloudlake create
```

It signs you in to Cloudflare, asks for a name, where in the world the content should be kept, and
whether you want an address under a domain of yours. **The place cannot be changed later**;
[the choices](docs/running.md#where-the-content-is-kept) include storage in the EU or the United States only.
When setup finishes the dashboard opens, where you choose a password.

It makes one Worker, one D1 database and one R2 bucket, all with the name you chose, and never touches what
exists. If it stops half-way, run it again.

| Then | |
| --- | --- |
| Connect a website or Studio you have | `npx cloudlake connect ../my-site` |
| Install the official Studio locally in a separate folder | `npx cloudlake studio --new` |
| Run a GROQ query, or see why it is slow with `--explain` | `npx cloudlake query '*[_type == "post"][0...5]'` |
| Choose the model for AI in the Studio | `npx cloudlake ai` |
| Optionally publish your Studio to your account | `npx cloudlake studio ./my-studio --deploy` |
| Import a dataset archive | `npx cloudlake import backup.tar.gz staging` |

A new Studio offers three plugins, all recommended and all optional: a media browser, AI, and Vision for trying out
GROQ queries. Others go into its `sanity.config.ts`, as in every Studio.

`connect` puts the address in the folder's settings and gives you a prompt for your coding agent, which changes
the code. The dashboard has the same prompt under **Connect**.

| Every day | |
| --- | --- |
| Open the dashboard, signed in | `npx cloudlake open` |
| See how it is doing, and what to do next | `npx cloudlake status` |
| Add somebody, or give them a new password | `npx cloudlake people add anna@example.com` |
| See requests as they happen | `npx cloudlake log --follow` |
| Use a domain of your own | `npx cloudlake domain cms.example.com` |
| Save a dataset in a file | `npx cloudlake export` |

`npx cloudlake --help` has the rest. One Cloudlake is what Sanity calls a project: people, tokens and one or more datasets. You can run several projects in one account, subject to provider limits and usage charges. `npx cloudlake list` shows them, and `-c <name>` says which one a command is about.

**For scripts and agents:** nothing is asked without a terminal. What is missing is named in the error, `--json` answers in JSON,
and `--yes` confirms. Exit code 2 means that the command was not complete, 3 that a person has to do something at Cloudflare first.

## Move content

Use the standard dataset archive for a move in either direction. A browser
download of raw NDJSON omits the media files. Keep archives outside version
control and protect them like the original data. They include drafts.

### Cloudlake to Sanity

1. In **Datasets → Export**, select the source dataset. From your Cloudlake
   checkout, save the archive. For example, with the correct project selected,
   run `npx cloudlake export production ../content.tar.gz`.
2. Sign in to the destination Sanity project and create an **empty, private**
   dataset called `migration`. From that project's directory, run the
   [official importer](https://www.sanity.io/docs/cli-reference/cli-datasets)
   with the actual archive path.

```sh
npx sanity@latest datasets import /path/to/content.tar.gz --dataset migration
```

### Sanity to Cloudlake

From the authorised source Sanity project, run a
[standard export](https://www.sanity.io/docs/content-lake/exporting-data)
with media and drafts. Then use the Cloudlake checkout for the second command.

```sh
npx sanity@latest datasets export production ../content.tar.gz
npx cloudlake import /path/to/content.tar.gz migration
```

Use a fresh private destination. The Cloudlake importer offers to create it.
It skips existing IDs by default. Avoid `--replace` for a trial. The local
archive import needs no Sanity API token.

### Before switching

Pause writes for the final copy. Check warnings, document and draft counts,
references, images and file downloads. Test preview and publishing against
the new destination. Keep the original until the checks pass. The archive
does not transfer schemas, history, accounts, credentials, permissions,
webhooks or separate comment and task datasets. Review releases, schedules,
cross-dataset references and hard-coded URLs separately. Reconfigure the
website and Studio, then [remove the plugin](docs/connecting.md#disconnect)
if returning to Sanity. Changing a URL alone never copies edits.
See [backup and restore](docs/running.md#backup-and-restore) for access and recovery.

### Optional direct import

Check the project owner's permission and the applicable service agreement first.
This path contacts Sanity, including when you use `--check`. Use the archive path
for development and testing with synthetic fixtures.

```sh
npx cloudlake import                               # asks for what it needs
npx cloudlake import --site ../my-site --check     # only looks, copies nothing
```

You need an API token of the Sanity project; "Viewer" is enough. Sanity is only read.

1. **It reads the code** of your website or Studio, if you give the folder, and stops when that is too
   old: `sanity` 6 or 7, `@sanity/client` 7 or 8, `next-sanity` 12 or 13. Update first, see that the site
   works with Sanity, and then move.
2. **It lists what will not come along**: history, comments, people, scheduled publications,
   and plugins that need Sanity's servers.
3. **It copies** documents, drafts and original files, and compares every one with the original.
   Webhooks come along switched off.
4. **It names the lines to change in your code.** With [connect/cloudlake.mjs](packages/server/connect/cloudlake.mjs) one
   setting then selects the backend. Copy any new edits before switching back.

Run it again to fetch what changed at Sanity since. Documents edited here in the meantime are left
as they are, and listed. Changes made here never go to Sanity.

Only move a project you are entitled to move, and check your agreement with Sanity first.

## Compatibility and service terms

We maintain four packages. `cloudlake` is the CLI, `@cloudlake/server` the backend
and dashboard it puts online. `@cloudlake/studio` is a removable configuration plugin, `@cloudlake/ai` an optional one for AI.
None ships a copy of Studio. Running `studio --new` installs the official `sanity` package
from npm and the plugins into your own project. You choose where to host it.

The plugin directs **Manage project**, **Invite members** and **Add CORS
origin** clicks to your Cloudlake dashboard. The starter also enables a
version-specific build hook for Tasks. You can omit both and use the
[configuration-only connector](packages/server/connect/cloudlake.mjs) and `/admin`.
See [connecting a Studio](docs/connecting.md) for installation and removal.

Cloudlake implements a subset of the APIs these tools use. It does not include
Sanity's hosted Content Lake software. A configured installation can serve
content without a Sanity account. Existing projects, plugins and settings may
still contact other services. Review network destinations before using private content.

The software licences and your service contracts cover different things.
Review the [Sanity subscription terms](https://www.sanity.io/legal/tos),
[Growth terms](https://www.sanity.io/legal/tos-growth) and your own agreement.
Both published versions restrict competitive development using the service.
See [how to contribute](CONTRIBUTING.md) for permitted test sources in this project.

## More

| | |
| --- | --- |
| [docs/connecting.md](docs/connecting.md) | Your own Studio, a website, live preview, a domain |
| [docs/running.md](docs/running.md) | Regions, roles, costs, backups, limits and speed |
| [docs/developing.md](docs/developing.md) | Run it locally, the tests, where the code is |
| [DECISIONS.md](DECISIONS.md) | What was chosen, and why |
| [STATUS.md](STATUS.md) | What is tested, what is not, known problems |

## Licences and credits

The Cloudlake authors license their work under [MIT](LICENSE). You can use,
modify and distribute it, including commercially. Keep the copyright and
permission notice with copies or substantial portions. Third-party material
retains its own terms.

- **Tijmen Hammer and the Liberty contributors** built the Rust engine that
  Cloudlake adapts for SQLite and WebAssembly. [Source and changes](packages/server/engine/vendor/README.md).
- **Sanity and its contributors** publish Studio, the client libraries, the GROQ
  specification and the conformance suite. The editor is MIT-licensed. Its
  dependency tree includes other licences.
- **The interface** uses React, Base UI, shadcn/ui, Tailwind CSS, Phosphor,
  Lucide, Inter and JetBrains Mono, among others.

See [third-party notices](THIRD-PARTY-NOTICES.md) for sources, licences and
attribution, and [the distribution guide](docs/licensing.md) for each build's
notices, source obligations and unresolved release checks.

Sanity and Sanity Studio are marks of their respective owner. Cloudflare and
Cloudflare Workers are trademarks or registered trademarks of Cloudflare, Inc.
in the US and elsewhere. Product names identify compatibility. The software
licence grants no rights to those marks or to content stored by users.
