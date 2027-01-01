# Run a server

## Everyday commands

| To | Run |
| --- | --- |
| Open a menu of what you can do | `npx cloudlake` |
| Open the dashboard, signed in | `npx cloudlake open` |
| Start the website and the Studio on this computer | `npx cloudlake dev` |
| See what is online, what runs on this computer, and what to do next | `npx cloudlake status` |
| Choose a new password for yourself | `npx cloudlake people reset` |
| Add somebody, or give them a new password | `npx cloudlake people add anna@example.com` |
| See requests as they happen | `npx cloudlake tail` |
| Use a domain of your own | `npx cloudlake domain cms.example.com` |
| Publish your Studio, so that editors can use it in any browser | `npx cloudlake deploy` |
| Add a demo website, with a Studio that previews it | `npx cloudlake demo` |
| Save a dataset in a file | `npx cloudlake export` |

`npx cloudlake --help` lists the rest. `npx cloudlake list` shows every Cloudlake in the account, and `-c <id>` chooses the one to use. In the folder of a project
you can leave it out. For a day, your computer remembers where a Cloudlake is, so that a command does not have to look through your accounts.

**For scripts and agents:** nothing is asked without a terminal. What is missing is named in the error, `--json` answers in JSON,
and `--yes` confirms. Exit code 2 means that the command was not complete, 3 that a person has to do something at Cloudflare first.

## Name and project ID

The **name** is what people see in the dashboard, when they sign in, and in a new Studio. Change it with **Rename** in the dashboard; a Studio has it in `sanity.config.ts`.
The **project ID** is made from the name at setup. To choose your own, answer **Change something first** before you create it, or use `--id`. "Acme Website" becomes `acme-website-cloudlake`. It is the `projectId` in your code, the name of the Worker and the database, and the value for `-c`. **You cannot change it later**, and it stays the same when you rename the Cloudlake. The ending keeps it apart from your website's own Worker: deploying a Worker replaces the one that already has its name.

Most people create one Cloudlake per project and add datasets such as production and development, under **Datasets** in the dashboard.
You can also run several websites from one Cloudlake, with a dataset for each. People, roles and API tokens then apply to all of them,
and `npx cloudlake deploy` puts one Studio online per Cloudlake; you can host others yourself.

## Where the content is kept

Chosen at setup, under **Change something first** or with `--region`, and **it cannot be changed later**:

| | |
| --- | --- |
| Nothing | Near the person who sets it up |
| `wnam`, `enam` | US West, US East |
| `weur`, `eeur` | Western, Eastern Europe |
| `apac`, `oc` | Asia-Pacific, Oceania |
| `eu`, `us` | Stays inside the EU, or the United States: a promise by Cloudflare |

The first six are a wish that Cloudflare follows when it can. `eu` and `us` are about
where the database, documents and files are stored. The server itself, resizing of images and the
cache of published content still run all over the world.

## Who may do what

| | Viewer | Editor | Administrator |
| --- | --- | --- | --- |
| Read everything, drafts included | yes | yes | yes |
| Comment | yes | yes | yes |
| Edit, publish, schedule, delete, upload, give tasks | | yes | yes |
| The dashboard: people, CORS origins, webhooks, API tokens, datasets, log | | | yes |

API tokens have the same roles. A token is shown once; only a hash of it
is stored. Revoking a token or removing a person works at once; making a dataset private
or removing a CORS origin takes up to ten seconds. New people get a link that
works once, within three days, and choose their own password. A forgotten one is replaced the same way: by an administrator in the
dashboard, or with `npx cloudlake people reset`. Whoever has access to the Cloudflare account can always get in with `npx cloudlake open`, and choose a new password with `npx cloudlake people reset`.

A **public** dataset lets anyone read what is published, never drafts. A
**private** one needs a token. In both, **images and files are readable by anyone
who has their address**, as on Sanity. The address contains a fingerprint of the
content and cannot be guessed.

### On another device

`npx cloudlake open --link` prints a link that signs in as an admin, for a browser on another computer or a phone. It works once, within 15 minutes, for whoever opens it first. Over SSH, `create` and `open` print it by themselves.

### Several Cloudlakes

With more than one in a Cloudflare account, the name at the top left of the dashboard opens a menu to the others. It lists only those where you are an admin with the same email address. Each has its own sign-in, once per browser.
After adding an admin in the dashboard, run `npx cloudlake open` or `update` once to refresh the menus.

### Staying signed in

A password signs a browser in for 30 days, for the Studio and the dashboard together: opening the API server’s `/admin` page uses the same session, and a second Studio
asks for one click. Signing out in either ends both. A new password, or removing somebody, signs them out in every browser. After `cloudlake open` the browser is signed in to the dashboard only.

## Costs

For a small site (a few editors, up to 100,000 visits a month, a few gigabytes
of images): **about $5 a month**, the price of the Workers Paid plan. Everything
else stays inside what the plan includes. Prices as of December 2026:

| | Included each month | Beyond that |
| --- | --- | --- |
| Requests | 10 million | $0.30 per million |
| Computing time | 30 million ms | $0.02 per million ms |
| Durable Object requests | 1 million | $0.15 per million |
| Durable Object time | 400,000 GB-s | $12.50 per million GB-s |
| Rows written | 50 million | $1.00 per million |
| Document storage | 5 GB | $0.20 per GB |
| Images and files (R2) | 10 GB | $0.015 per GB, from 2027 $0.0185 |
| Different image sizes | 5,000 | see below |

- **Images are the first limit you may meet.** Each picture in each size counts
  once a month. Without an Images Paid plan, new sizes beyond 5,000 fail until
  the next month and nothing is billed; with one, $0.50 per 1,000.
- The amounts are for the whole Cloudflare account, not for Cloudlake alone.
- Cached answers count as requests, and a query probably counts twice: once for the server and once for its cache. So count on
  5 million queries a month, not 10. Traffic out of R2 is free.
- Cloudflare can stop at a
  [spending limit](https://developers.cloudflare.com/workers/platform/spend-management/) you set.

## Updates

```sh
npx cloudlake@latest update -c <name>     # puts the version of this command online
npx cloudlake@latest update --check       # says what it would do
```

Content, people, settings and addresses stay. Your Studio and website are not touched; they are your own code. An update cannot be taken back: a server that is older
than its datasets refuses them, so do not choose an earlier version in the Cloudflare dashboard. To be safe, [export](moving.md) what you cannot lose first. If a command says that the server is newer, run it again
with `npx cloudlake@latest`.

## AI

A Studio made by `create` or `studio --new` in a terminal has AI with Cloudflare's Workers AI, which needs no key. Under **AI** in the dashboard an administrator
chooses another model, enters an API key, sets the daily limit or turns AI off. A model is tried once, and kept only when it works. The same from the terminal:

```sh
npx cloudlake ai                              # shows the model and its use, or sets one up
npx cloudlake ai setup                        # chooses another model
npx cloudlake ai --model claude-haiku-5-5     # another model, with the key that is there
npx cloudlake ai --limit 1000                 # requests a day (UTC) for all editors together; the default is 500
npx cloudlake ai off                          # turns AI off and deletes the key
```

| | Key | Who bills |
| --- | --- | --- |
| Cloudflare Workers AI, Gemma 4: the default | none | Cloudflare, after 10,000 free Neurons a day |
| Anthropic, such as `claude-sonnet-5-5` | yours | Anthropic |
| OpenAI, such as `gpt-6-luna` | yours | OpenAI |

- The menu in the Studio is a plugin: [@kerns/cloudlake-studio-ai](../packages/studio-ai/README.md). Without it editors see nothing of AI.
- Only editors and administrators can use it. The server never writes to a dataset for it: it returns a proposal, and the Studio
  saves what the editor accepts, with that person's rights.
- **The text of the document goes to the provider**, and the picture for an alternative text, each time an editor asks. Leave a field out
  with `options: {ai: false}`. The log has the request, not the text.
- The key is stored in the project's database, encrypted with the Worker's `SETUP_CODE`, and no answer of the API contains it. If you change `SETUP_CODE`,
  enter the key again.
- Every administrator can change the model and the limit, also when somebody else pays for it.
- The limit bounds your bill: each request counts, whether or not the answer is used, and takes at most 200,000 characters. A long text
  takes several. Set a spending limit at the provider too.
- `--url` sends requests to a gateway that speaks the provider's API. A key is only ever sent to the address it was given for.
- Text in a document can try to steer the model. It has no tools and sees nothing but that document, and a person reads the proposal; so the worst it can do is a bad proposal.

## The log

What the server was asked and what it did, as it happens: queries, changes, pictures, sign-ins, and the webhooks it sent.
In the dashboard under **Log**, or in the terminal:

```sh
npx cloudlake tail                              # every new line, until Ctrl+C
npx cloudlake log --failed                      # what went wrong
npx cloudlake log --kind read --slow 500        # queries that took half a second or more
npx cloudlake log --limit all --json > log.ndjson
npx cloudlake log --help
```

- A line says when, what (with the query and its parameters), the answer and how long it took, who asked, and from which origin.
  Give queries a [request tag](https://www.sanity.io/docs/content-lake/reference-api-request-tags) to tell them apart.
- **"Blocked"** means the request came from an origin that is not under CORS origins, so the browser discarded the response. Open the line to add the origin, or see the list under **CORS origins**.
- **Open in Vision**, on a query, runs it again in your Studio: as you, on the content of now. The log keeps the question, not the answer. The Studio needs
  `@sanity/vision` under its usual name, and to be at the root of its origin. The button is not there for queries over 4,000 characters, with parameters the log cut or hid, or of a release.
- It appears 2 to 4 seconds after the request. Lines are written together after the answer has gone out, so visitors do not
  wait. If Cloudflare stops a server process at that moment, its last lines are lost: the log is for finding out what
  happened, not for counting.
- Lines are kept for a week, and are gone within six hours after that. A busy site may reach 500 MB sooner; then the oldest go first. Anybody who
  sends very many requests can bring that about.
- Not in it: passwords, API tokens, anyone's IP address, the content of documents, what a webhook sent. Parameters named
  like a secret are hidden. **The queries and other parameters are in it**, and so are the names of the people who sign in. If your
  website puts what visitors type into a query, that is in the log for a week too.
- Also not in it: what somebody looks up in the dashboard, and browsers asking for permission when the answer was yes.
- The API is Cloudlake's own: `GET /v1/projects/<project>/log`, for administrators, with `kind`, `failed`, `slow`, `from`, `text`, `limit`,
  and `before` or `after` with the `id` of a line.

Cost: one more request to a Durable Object and two rows (one to write, one to delete) for every 100 lines, or for every 2 seconds in which a server process
is busy. For a small site that stays inside what the plan includes. An open Log page, or `tail`, asks every 2 seconds: 1,800 requests an hour.

## Queries from the terminal, and why one is slow

```sh
npx cloudlake query '*[_type == "post"] | order(publishedAt desc)[0...5]{title}'
npx cloudlake query '*[slug.current == $slug][0]' --param slug=hello --perspective drafts
npx cloudlake query '…' --explain
```

It prints JSON and only reads, so a coding agent can use it too. Without access to your Cloudflare account it needs `CLOUDLAKE_URL` and
`CLOUDLAKE_TOKEN`; a token with the Viewer role is enough.

`--explain` prints the query plan. Vision shows the same under **Explain**, and the API gives it with `explain=true`, or `explain=only` without the result:

```
1. Scan
   SQLite: SEARCH c USING INDEX documents_type (type=? AND variant=?)
   Filter in SQLite: _type ==
   Filter in the engine: on each document read, because SQLite covers only part of the filter
   Order: title, in the engine, from the sort values of every document found
   Slice: in the engine, on the documents that pass
   Documents read: 412 of 1204 found
```

- **"goes through every document"**: no index fits. Add a condition on `_type`, `_id`, `slug.current` or a reference (`author._ref == $id`).
- **Filter in the engine**: these documents are read to find out. The usual reason is `->` in a filter: compare `author._ref` instead of `author->name`.
- **Order in the engine** reads the sort values of everything found. `_id`, `_createdAt` and `_updatedAt` are sorted in SQLite; with `[0...10]` after it, only ten documents are read.
- **Documents read** far above the number of results is what costs time.

A plan is made by running the query, also with `only`: that is when the engine learns which scans it needs. It holds no values of parameters and no content.
Only signed-in people and tokens get one. The format is Cloudlake's own, not Sanity's, and can change; do not parse it.

## An address of your own

```sh
npx cloudlake domain cms.example.com
```

The domain has to be in the same Cloudflare account. Cloudflare makes the DNS record and the certificate, usually within a minute or two;
a domain that has just moved to Cloudflare can take a day. The `workers.dev` address goes on working, and so does code that uses it.

`create` asks for an address when the account has a domain. With the demo, the three stand next to each other:

| | Address |
| --- | --- |
| Website | `acme.example.com` |
| Dashboard and API | `acme-cms.example.com` |
| Studio | `acme-studio.example.com` |

If you choose `cms.example.com` for the server instead, the Studio gets `cms-studio.example.com` and a demo website `cms-website.example.com`.

Cloudlake never takes an address from something else. It refuses:

- the domain itself, such as `example.com`
- a name that has a DNS record, also one for mail
- a name that belongs to another Worker, or that a Worker route covers
- a name where a website responds because of a wildcard record such as `*.example.com`

If you made a DNS record for Cloudlake beforehand, delete it first. Cloudflare makes the right one. A domain you have just bought often comes with
records for a parking page; a name without one, such as `acme.example.com`, works right away.

With a wildcard record, a name can be in use without a record of its own. If nothing responds there, Cloudlake shows you the names and asks before it uses them.
It cannot see everything: a service that isn't a website, or one that is turned off at the moment, looks like nothing. Say no when you are not sure.

`npx cloudlake domain remove cms.example.com` takes it away again.

## Backup and restore

Open **Datasets → Export** to choose a dataset. The browser download is raw
NDJSON and omits binary files. For a [backup or a move](moving.md)
use a full archive. Review warnings and compare asset counts. The Cloudlake
CLI flags a mismatch and leaves the archive for inspection. Pause edits during
a final export and keep all downloads outside version control.

```sh
npx cloudlake export production backup.tar.gz
npx cloudlake import backup.tar.gz production            # adds what is missing
npx cloudlake import backup.tar.gz production --replace  # overwrites the same IDs
```

On a computer without access to the Cloudflare account, such as a scheduled job, set `CLOUDLAKE_URL` and `CLOUDLAKE_TOKEN`: an API token with
the role Viewer to export, Editor to import.

An import that stopped halfway has to be repeated with `--replace`. Without it, the
documents that made it are skipped, and they stay without their pictures.

The file is a standard dataset export: documents, drafts, images and files. [Export and import](moving.md)
describes the format. Two things to know:

- **History is not in it**, nor are comments, people, tokens and settings. Tasks are in
  a dataset of their own, `<name>-comments`, which can be exported too. People, tokens and settings are in D1:
  `npx wrangler d1 export <name> --remote --output people.sql`. Cloudflare can
  also return a D1 database to any minute of the last 30 days.
- The standard importer writes documents first and connects references and
  pictures second, so those documents get a new `_updatedAt`.

Test a restore into an empty dataset now and then. A backup nobody has restored
is a hope.

## Limits

| | |
| --- | --- |
| A dataset | 10 GB, history included. A document of 6 KB takes about 18 KB when created. |
| A document | 1.9 MB |
| One request to change documents | 8 MB |
| An image | 100 MB, on Cloudflare's Free and Pro plans. Cloudflare resizes up to 20 MB: a larger PNG is resized from a smaller copy made at upload, and any other format is shown at full size. JPEG, PNG, WebP, GIF, SVG. AVIF, HEIC and TIFF are accepted but untested. `auto=format` answers in WebP; ask for `fm=avif` to get AVIF. |
| A file | 100 MB, on Cloudflare's Free and Pro plans |
| Writes | One at a time per dataset, as each has a single thread |

Queries narrow with indexes on the ID, type, slug, dates and references.
Measured with 10,000 documents of 6 KB. "Deployed" is the time on Cloudflare,
without the way there and back:

| | Deployed | On a Mac mini | Memory used by the engine |
| --- | --- | --- | --- |
| Fetch by ID | 3 ms | 0.5 ms | 3.4 MB |
| Filter by slug | 3 ms | 0.9 ms | 3.4 MB |
| Filter by type, sort, first page | 145 ms | 71 ms | 4.1 MB |
| Join over references | 45 ms | 18 ms | 4.1 MB |
| Text search in titles | 48 ms | 20 ms | 5.9 MB |
| Text search in whole documents, with scores | 1.4 s | 0.6 s | 6.2 MB |

Published answers for anonymous visitors come from the cache, without running the query again.

Many visitors at once, measured on 29 December 2026 from one busy Mac against the demo (19 documents, 10 posts
with their authors per answer). Every request was answered, none failed:

| 50 at once | Answers a second | Half within | 95% within |
| --- | --- | --- | --- |
| Published, from the cache | 4,234 | 10 ms | 16 ms |
| A new query every time, so never from the cache | 434 | 104 ms | 184 ms |

A second Cloudlake in the same account answered as fast during this as without it. Two things make a site skip the cache: a **private**
dataset, and a token sent with the request. Such a site should keep its own finished pages. With 10,000 documents a
sorted list takes about 0.15 s, and a dataset answers one uncached query at a time, so about seven a second.

A query that would take too much time or memory is refused with an explanation;
it never returns part of an answer.

## Deploy to Cloudflare button

`packages/server` is a folder that is complete in itself, as the
[Deploy to Cloudflare button](https://developers.cloudflare.com/workers/platform/deploy-buttons/) needs.
Once the repository is public, add this with its own address:

```md
[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=<repository address>/tree/main/packages/server)
```

The button asks for a `SETUP_CODE`: any secret of 16 characters or more
(`openssl rand -base64 24`). Afterwards open `/setup` on the new address, enter
the code and create the administrator. That page works once. The button deploys
the server only; connect a Studio as described in [connecting.md](connecting.md).

## Remove it

Export first. `npx cloudlake remove -c <id>` shows what it will delete and asks you to type the project ID. It deletes the Worker, its D1
database, its R2 bucket with every file, the Studio that `cloudlake deploy` put online, and the demo website. Pictures and files that were deleted in the Studio stay in R2 until then, because old
versions of documents still use them.
